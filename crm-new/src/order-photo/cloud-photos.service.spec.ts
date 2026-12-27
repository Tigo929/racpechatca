import type { CloudCount } from './cloud-link';
import { CloudPhotosService } from './cloud-photos.service';
import type { DtoCreateLead } from './dto/create-lead.dto';

const LINK = 'https://disk.yandex.ru/d/abc';
const NOTE = [
  `💬 Клиент просит: Фото в облаке: ${LINK}`,
  'Товар: Фото 7,5×10 без полей',
  'Slug: foto-7-5x10-bez-polej',
].join('\n');

const counted = (photos: number): CloudCount => ({
  status: 'ok',
  photos,
  folders: [],
  videos: 0,
  archives: 0,
});

const lead = (over: Partial<DtoCreateLead> = {}) =>
  ({
    name: 'Клиент',
    productSlug: 'foto-7-5x10-bez-polej',
    productName: 'Фото 7,5×10 без полей',
    productCategory: 'PHOTO',
    comment: `Фото в облаке: ${LINK}`,
    photosCount: 0,
    ...over,
  }) as DtoCreateLead;

interface Item {
  id: string;
  quantity: number;
  price: number;
  isFreePrice: boolean;
}

function build(
  options: {
    count?: CloudCount;
    price?: number | null;
    items?: Item[];
    order?: Record<string, unknown>;
  } = {},
) {
  const update = jest.fn().mockResolvedValue({});
  const orderPhoto = {
    findUnique: jest.fn().mockResolvedValue({
      note: NOTE,
      status: 'LEAD',
      isUrgent: false,
      productCategory: 'PHOTO',
      deliveryCost: 0,
      items: options.items ?? [],
      ...options.order,
    }),
    update,
  };
  const prisma = {
    orderPhoto,
    $transaction: (fn: (tx: unknown) => unknown) => fn({ orderPhoto }),
  };
  const items = {
    updateItemOrder: jest.fn().mockResolvedValue({}),
    addItemToOrder: jest.fn().mockResolvedValue({}),
  };
  const service = new CloudPhotosService(prisma as never, items as never);
  const count = jest
    .spyOn(service, 'count')
    .mockResolvedValue(options.count ?? counted(107));
  jest
    .spyOn(service, 'unitPrice')
    .mockResolvedValue(options.price === undefined ? 10 : options.price);
  return { service, items, update, count };
}

const item = (over: Partial<Item> = {}): Item => ({
  id: 'i1',
  quantity: 0,
  price: 0,
  isFreePrice: false,
  ...over,
});

describe('заявка со ссылкой вместо файлов', () => {
  it('получает количество, цену и сумму', async () => {
    const { service } = build();
    const cloud = await service.prepareLead(lead());
    expect(cloud?.dto).toMatchObject({
      quantity: 107,
      unitPrice: 10,
      total: 1070,
    });
    expect(cloud?.line).toContain('107 шт');
    expect(cloud?.retry).toBe(false);
  });

  it('облако не ответило — заявка живёт, досчитаем позже', async () => {
    const { service } = build({ count: { status: 'failed' } });
    const cloud = await service.prepareLead(lead());
    expect(cloud?.dto.quantity).toBeUndefined();
    expect(cloud?.line).toContain('считаем');
    expect(cloud?.retry).toBe(true);
  });

  it('папка закрыта — повторять незачем, причина названа', async () => {
    const { service } = build({ count: { status: 'closed' } });
    const cloud = await service.prepareLead(lead());
    expect(cloud?.retry).toBe(false);
    expect(cloud?.line).toContain('не открывается');
  });

  it('сайт не назвал цену — количество не теряем', async () => {
    const { service } = build({ price: null });
    const cloud = await service.prepareLead(lead());
    expect(cloud?.dto).toMatchObject({ quantity: 107, unitPrice: 0, total: 0 });
    expect(cloud?.retry).toBe(true);
  });

  it('обычные заявки не трогает и в облако не ходит', async () => {
    const { service, count } = build();
    for (const over of [
      { quantity: 20 },
      { comment: 'без ссылки' },
      { productCategory: 'CANVAS' as const },
      { productSlug: 'obraschenie' },
    ]) {
      expect(await service.prepareLead(lead(over))).toBeNull();
    }
    expect(count).not.toHaveBeenCalled();
  });
});

describe('пересчёт из карточки', () => {
  it('пустую позицию заполняет сам', async () => {
    const { service, items } = build({ items: [item()] });
    expect(await service.recount('o1')).toEqual({
      status: 'ok',
      photos: 107,
      applied: true,
    });
    expect(items.updateItemOrder).toHaveBeenCalledWith('i1', {
      quantity: 107,
      price: 10,
    });
  });

  it('позиции нет — заводит из товара заявки', async () => {
    const { service, items } = build();
    await service.recount('o1');
    expect(items.addItemToOrder).toHaveBeenCalledWith('o1', {
      formatPaper: 'Фото 7,5×10 без полей',
      typePaper: 'GLOSS',
      quantity: 107,
      price: 10,
    });
  });

  it('вписанное человеком меняет только по кнопке, цену оставляет', async () => {
    const filled = [item({ quantity: 100, price: 12 })];
    const silent = build({ items: filled });
    expect((await silent.service.recount('o1')).applied).toBe(false);
    expect(silent.items.updateItemOrder).not.toHaveBeenCalled();

    const asked = build({ items: filled });
    await asked.service.recount('o1', { replace: true });
    expect(asked.items.updateItemOrder).toHaveBeenCalledWith('i1', {
      quantity: 107,
      price: 12,
    });
  });

  it('несколько позиций и перепечатку за 0 ₽ не трогает', async () => {
    const two = build({
      items: [item({ quantity: 50, price: 10 }), item({ id: 'i2' })],
    });
    expect((await two.service.recount('o1', { replace: true })).applied).toBe(
      false,
    );
    const free = build({ items: [item({ quantity: 3, price: 0 })] });
    expect((await free.service.recount('o1')).applied).toBe(false);
  });

  it('первая сумма даёт бесплатную доставку и срочную надбавку', async () => {
    const { service, update } = build({
      count: counted(200),
      items: [item()],
      order: { deliveryCost: 300, isUrgent: true },
    });
    await service.recount('o1');
    expect(update).toHaveBeenCalledWith({
      where: { id: 'o1' },
      data: { urgencyFee: 1200, deliveryCost: 0 },
    });
  });

  it('доставку заказа в работе не переигрывает', async () => {
    const { service, update } = build({
      count: counted(200),
      items: [item()],
      order: { deliveryCost: 300, status: 'NEW' },
    });
    await service.recount('o1');
    // Единственная запись — строка о пересчёте в примечании.
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('закрытая папка: пишем причину, заказ не меняем', async () => {
    const { service, items, update } = build({
      count: { status: 'closed' },
      items: [item()],
    });
    expect(await service.recount('o1')).toEqual({
      status: 'closed',
      photos: null,
      applied: false,
    });
    const [[call]] = update.mock.calls as [[{ data: { note: string } }]];
    expect(call.data.note).toContain('не открывается');
    expect(items.updateItemOrder).not.toHaveBeenCalled();
  });

  it('без ссылки в примечании — понятный отказ', async () => {
    const { service } = build({ order: { note: 'Имя: А' } });
    await expect(service.recount('o1')).rejects.toThrow('нет ссылки');
  });
});
