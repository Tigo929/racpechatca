import type { PrismaService } from 'src/prisma/prisma.service';
import type { TelegramService } from 'src/telegram/telegram.service';
import { buildLayoutAsk } from './layout-ask';
import { LayoutAskService, askStatus } from './layout-ask.service';

const shirt = (
  marketplaceArticle: string | null,
  size = 'M',
  quantity = 1,
) => ({
  marketplaceArticle,
  color: 'Чёрный',
  size,
  quantity,
});

describe('текст просьбы', () => {
  it('«Глаза»: фото, фраза, имя, дата — в порядке полей редактора', () => {
    const text = buildLayoutAsk(
      { number: '111-222', items: [shirt('eyes-black-M')] },
      'eyes',
    );
    const at = ['Фото глаз', 'Фраза', 'Имя', 'Дата'].map((s) =>
      text.indexOf(s),
    );
    expect(at.every((i) => i > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(text).toContain('`111-222`');
    expect(text).not.toContain('Футболок в заказе');
  });

  it('«Папа»: четыре фото по буквам нужного алфавита', () => {
    const ask = (...articles: (string | null)[]) =>
      buildLayoutAsk(
        { number: '1', items: articles.map((a) => shirt(a)) },
        'papa',
      );
    expect(ask('ПАПА-black-XL')).toContain('Фото для первой буквы «П»');
    expect(ask('papa-black-L')).toContain('Фото для первой буквы «P»');
    // Слово неизвестно или разное — букв не называем, чтобы не ошибиться.
    expect(ask(null)).toMatch(/Фото для первой буквы\n/);
    expect(ask('papa-black-L', 'ПАПА-black-L')).toMatch(
      /Фото для первой буквы\n/,
    );
  });

  it('обычный заказ с шаблоном «Глаза»: в списке только его футболки', () => {
    const text = buildLayoutAsk(
      {
        number: '1',
        items: [
          { ...shirt(null, 'M', 2), template: 'eyes' },
          { ...shirt(null, 'L'), template: null },
        ],
      },
      'eyes',
    );
    expect(text).toContain('размер M × 2 шт');
    expect(text).not.toContain('размер L');
  });

  it('шаблон сменили: просим данные для него, а не для артикула', () => {
    const items = [{ ...shirt('eyes-black-M'), template: 'papa-ru' }];
    const text = buildLayoutAsk({ number: '1', items }, 'papa');
    expect(text).toContain('футболка «ПАПА»');
    expect(text).toContain('Фото для первой буквы «П»');
    expect(text).not.toMatch(/глаз/i);
  });

  it('кастом: какую футболку заказали, условия печати и просьба прислать фото', () => {
    const text = buildLayoutAsk(
      {
        number: '111-222',
        items: [shirt('customer-black-1-M'), shirt('eyes-black-L', 'L')],
      },
      'custom',
    );
    expect(text).toContain(
      'Вы заказали футболку со своим принтом: цвет чёрный, размер M. Заказ `111-222`.',
    );
    expect(text).toContain('с одной стороны, размер принта до формата А4');
    expect(text).toContain(
      'В каком виде вы их пришлёте, в таком мы и напечатаем',
    );
    expect(text).toContain('в сумму заказа обработка не входит');
    expect(text).not.toMatch(/глаз|букв|Футболок в заказе/);
  });

  it('кастом на две футболки — фото просим для каждой', () => {
    const text = buildLayoutAsk(
      {
        number: '1',
        items: [shirt('customer-black-1-M'), shirt('customer-white-1-L', 'L')],
      },
      'custom',
    );
    expect(text).toContain('Вы заказали футболки со своим принтом. Заказ `1`.');
    expect(text).toContain('Футболок в заказе 2, пришлите фото для каждой');
    expect(text).toContain('размер L');
  });

  it('несколько футболок — перечисляем только свои', () => {
    const text = buildLayoutAsk(
      {
        number: '1',
        items: [
          shirt('eyes-black-M', 'M'),
          shirt('eyes-black-L', 'L'),
          shirt('papa-black-S', 'S'),
        ],
      },
      'eyes',
    );
    expect(text).toContain('Футболок в заказе 2');
    expect(text).toContain('размер L');
    expect(text).not.toContain('размер S');
  });

  it('одна позиция на две штуки — это тоже две футболки', () => {
    expect(
      buildLayoutAsk(
        { number: '1', items: [shirt('eyes-black-M', 'M', 2)] },
        'eyes',
      ),
    ).toContain('Футболок в заказе 2');
  });

  it('для чата без разметки номер идёт без кавычек', () => {
    expect(
      buildLayoutAsk({ number: '111', items: [] }, 'eyes', 'other'),
    ).not.toContain('`');
  });
});

function build(order: object, last: object | null = null) {
  const now = new Date();
  const layoutAsk = {
    findFirst: jest.fn().mockResolvedValue(last),
    findMany: jest.fn().mockResolvedValue([] as unknown[]),
    create: jest.fn((args: { data: object }) =>
      Promise.resolve({
        id: 'a1',
        status: 'queued',
        createdAt: now,
        updatedAt: now,
        sentAt: null,
        ...args.data,
      }),
    ),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    update: jest
      .fn()
      .mockResolvedValue({ order: { numberOrder: '20261223-289' } }),
  };
  const telegram = { sendToOwner: jest.fn().mockResolvedValue(undefined) };
  const prisma = {
    layoutAsk,
    orderPhoto: {
      findUnique: jest.fn().mockResolvedValue({
        numberOrder: '20261223-289',
        marketplaceOrderNumber: null,
        clientTelegram: null,
        communicationPlatform: 'OZON',
        urlCommunication: 'https://seller.ozon.ru/chat/1',
        tshirtItems: [shirt('eyes-black-M')],
        ...order,
      }),
    },
  };
  const service = new LayoutAskService(
    prisma as unknown as PrismaService,
    telegram as unknown as TelegramService,
  );
  return { service, layoutAsk, telegram };
}

describe('кнопка «Запросить данные»', () => {
  it('ник берётся из заказа с площадки и из заявки в Telegram', async () => {
    for (const order of [
      { clientTelegram: '@client_one' },
      {
        communicationPlatform: 'TELEGRAM',
        urlCommunication: 'https://t.me/client_one',
      },
    ]) {
      const { service, layoutAsk } = build(order);
      await expect(service.request('o1', 'eyes')).resolves.toMatchObject({
        status: 'queued',
      });
      expect(layoutAsk.create.mock.calls[0][0].data).toMatchObject({
        username: 'client_one',
        kind: 'eyes',
      });
    }
  });

  it('без Telegram не отправляем, а текст для копирования отдаём', async () => {
    const { service, layoutAsk } = build({});
    await expect(service.request('o1', 'eyes')).rejects.toThrow(
      'нет Telegram клиента',
    );
    expect(layoutAsk.create).not.toHaveBeenCalled();
    const view = await service.overview('o1', 'eyes');
    expect(view.telegram).toBeNull();
    expect(view.text).toContain('Фото глаз');
  });

  it('второе нажатие, пока первое не ушло, сообщение не дублирует', async () => {
    const now = new Date();
    const { service, layoutAsk } = build(
      { clientTelegram: '@client_one' },
      {
        id: 'a0',
        status: 'sending',
        createdAt: now,
        updatedAt: now,
        sentAt: null,
      },
    );
    await expect(service.request('o1', 'eyes')).resolves.toMatchObject({
      id: 'a0',
    });
    expect(layoutAsk.create).not.toHaveBeenCalled();
  });

  it('greeter получает просьбу один раз, даже если итог потеряется', async () => {
    const { service, layoutAsk } = build({});
    layoutAsk.findMany.mockResolvedValue([
      {
        id: 'a1',
        status: 'queued',
        username: 'c',
        text: 'т',
        order: { numberOrder: '1' },
      },
    ]);
    await expect(service.pending(1)).resolves.toHaveLength(1);
    expect(layoutAsk.updateMany).toHaveBeenCalledWith({
      where: { id: 'a1', status: 'queued' },
      data: { status: 'sending' },
    });
    // Кто-то успел раньше — не отдаём.
    layoutAsk.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.pending(1)).resolves.toEqual([]);
  });

  it('об отказе узнаёт владелец, об удаче и паузе — нет', async () => {
    const { service, telegram } = build({});
    await service.mark('a1', 'sent');
    await service.mark('a1', 'flood');
    expect(telegram.sendToOwner).not.toHaveBeenCalled();
    await service.mark('a1', 'not_found');
    expect(telegram.sendToOwner).toHaveBeenCalledWith(
      expect.stringContaining('такого ника'),
    );
  });

  it('залежавшаяся просьба не висит «в очереди» вечно', () => {
    const now = Date.now();
    const row = (status: string, minutes: number) => ({
      id: 'a',
      kind: 'eyes',
      status,
      createdAt: new Date(now - minutes * 60_000),
      updatedAt: new Date(now - minutes * 60_000),
      sentAt: null,
    });
    expect(askStatus(row('queued', 5), now)).toBe('queued');
    expect(askStatus(row('queued', 90), now)).toBe('error');
    expect(askStatus(row('sending', 1), now)).toBe('sending');
    expect(askStatus(row('sending', 30), now)).toBe('unknown');
    expect(askStatus(row('sent', 9999), now)).toBe('sent');
  });
});
