import { ConflictException, NotFoundException } from '@nestjs/common';
import { validate } from 'class-validator';
import sharp from 'sharp';
import type { ApprovalStorageService } from 'src/approval/approval-storage.service';
import type { StickerService } from 'src/order-photo/sticker.service';
import type { PrismaService } from 'src/prisma/prisma.service';
import type { PartnerActionService } from 'src/telegram/partner-action.service';
import type { DeliveryQrStorageService } from './delivery-qr-storage.service';
import { DtoProductionStatus } from './dto/production-order.dto';
import type { PartnerSettingsService } from './partner-settings.service';
import { PartnerProductionService } from './partner-production.service';
import type { ProductionOrder } from './production-order';
import type { TechSpecStorageService } from './tech-spec-storage.service';

/**
 * Заявки для портала исполнителя.
 *
 * Главное здесь — границы: наружу идут только заявки из темы «Тз»,
 * без клиента и без примечания заказа, а закрытую заявку портал
 * не может вернуть в работу.
 */
const PRINT = {
  templateKey: 'tshirt_black_back',
  printFile: 'print-1.webp',
  printOriginalName: 'макет.png',
  widthMm: 285,
  heightMm: 213.8,
};

function item(over: Record<string, unknown> = {}) {
  return {
    id: 'item-1',
    color: 'Чёрная',
    size: 'M',
    quantity: 1,
    printLocation: 'BACK',
    printType: 'DTF',
    pricePosition: 1200,
    designCost: 0,
    thermalCost: 70,
    blankCost: 260,
    clientItem: false,
    ...over,
  };
}

function approval(over: Record<string, unknown> = {}) {
  return {
    id: 'appr-1',
    itemId: 'item-1',
    version: 1,
    updatedAt: new Date('2026-12-25T12:00:00Z'),
    shirtColor: 'Чёрный',
    shirtSize: 'M',
    comment: 'Отступ 7 см',
    sides: { BACK: PRINT },
    ...over,
  };
}

function order(over: Record<string, unknown> = {}): ProductionOrder {
  return {
    id: 'order-1',
    numberOrder: '20261225-356',
    createdAt: new Date('2026-12-25T10:00:00Z'),
    updatedAt: new Date('2026-12-25T11:00:00Z'),
    executorSentAt: new Date('2026-12-25T11:00:00Z'),
    sourceOrder: 'AVITO',
    status: 'SENT',
    deadline: null,
    tshirtModel: null,
    techSpecPhotoPath: null,
    techSpecPhotoPaths: ['techspec-order-1-1.webp'],
    partnerTgChatId: '-100',
    partnerTgMessageId: 77,
    tshirtItems: [item()],
    items: [],
    approvals: [approval()],
    // Чего портал видеть не должен, даже если выборка это принесёт.
    note: 'Звонить +7 900 000-00-00',
    recipientName: 'Клиент',
    ...over,
  } as unknown as ProductionOrder;
}

const png = (alpha: number) =>
  sharp({
    create: {
      width: 60,
      height: 40,
      channels: 4,
      background: { r: 200, g: 0, b: 0, alpha },
    },
  });

function build(orders: ProductionOrder[], source?: Buffer, original = true) {
  const apply = jest.fn().mockResolvedValue('READY');
  const findMany = jest.fn(({ where }: { where: { id?: { in: string[] } } }) =>
    Promise.resolve(
      where.id ? orders.filter(({ id }) => where.id!.in.includes(id)) : orders,
    ),
  );
  const findFirst = jest.fn(({ where }: { where: { id: string } }) =>
    Promise.resolve(orders.find(({ id }) => id === where.id) ?? null),
  );
  const findDeleted = jest.fn().mockResolvedValue([
    {
      orderId: 'order-9',
      numberOrder: '20261207-051',
      deletedAt: new Date('2026-12-11T14:38:18Z'),
    },
  ]);
  const service = new PartnerProductionService(
    {
      orderPhoto: { findMany, findFirst },
      orderDeletion: { findMany: findDeleted },
    } as unknown as PrismaService,
    {
      get: () => Promise.resolve({ partnerRateBasisPoints: 3000 }),
    } as unknown as PartnerSettingsService,
    {
      read: () =>
        Promise.resolve({
          buffer: Buffer.from('лист'),
          contentType: 'image/webp',
        }),
    } as unknown as TechSpecStorageService,
    {
      readPrintSource: () =>
        source
          ? Promise.resolve({ buffer: source, original })
          : Promise.reject(new NotFoundException()),
    } as unknown as ApprovalStorageService,
    {
      generateTshirtSticker: () =>
        Promise.resolve({ buffer: Buffer.from('pdf'), filename: 's.pdf' }),
    } as unknown as StickerService,
    { apply } as unknown as PartnerActionService,
    {
      read: (name: string) =>
        Promise.resolve({
          buffer: Buffer.from(name),
          contentType: 'application/pdf',
        }),
    } as unknown as DeliveryQrStorageService,
  );
  return { service, apply, findMany, findFirst, findDeleted };
}

describe('список заявок', () => {
  it('отдаёт всё, что нужно для печати', async () => {
    const { orders } = await build([order()]).service.list({});

    expect(orders[0]).toMatchObject({
      number: '20261225-356',
      source: 'avito',
      source_label: 'Авито',
      status: 'sent',
      cancelled: false,
      comment: 'Отступ 7 см',
      // 1200 − 330 материалов = 870, 30 % — 261 ₽.
      payout: { share: 261, materials: 330, total: 591 },
    });
    expect(orders[0].items).toEqual([
      expect.objectContaining({
        product: 'Футболка',
        color: 'Чёрный',
        size: 'M',
        quantity: 1,
        print_location: 'BACK',
        print_type: 'DTF',
        prints: [{ side: 'BACK', width_cm: 28.5, height_cm: 21.38 }],
        payout: { share: 261, materials: 330, total: 591 },
      }),
    ]);
  });

  it('клиента и примечания заказа в ответе нет', async () => {
    const answer = JSON.stringify(await build([order()]).service.list({}));

    expect(answer).not.toContain('900');
    expect(answer).not.toContain('Клиент');
    expect(answer).not.toContain('note');
  });

  it('берёт только заявки из темы «Тз»', async () => {
    const { service, findMany } = build([order()]);
    await service.list({});

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          productCategory: 'TSHIRT',
          isMarketplacePrint: false,
          partnerTgMessageId: { not: null },
        },
      }),
    );
  });

  it('удалённая в CRM заявка приходит отдельно, чтобы её не печатали', async () => {
    const { service, findDeleted } = build([order()]);
    const { deleted } = await service.list({ updatedSince: '2026-12-01' });

    expect(deleted).toEqual([
      {
        id: 'order-9',
        number: '20261207-051',
        deleted_at: new Date('2026-12-11T14:38:18Z'),
      },
    ]);
    expect(findDeleted).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          restoredAt: null,
          deletedAt: { gte: new Date('2026-11-30T21:00:00Z') },
        }) as unknown,
      }),
    );
  });

  it('правка макета считается изменением заявки', async () => {
    // Сам заказ не менялся с 11:00, макет — с 12:00.
    const { service } = build([order()]);
    const since = (updatedSince: string) => service.list({ updatedSince });

    expect((await since('2026-12-25T11:30:00Z')).orders).toHaveLength(1);
    expect((await since('2026-12-25T12:30:00Z')).orders).toHaveLength(0);
  });

  it('дата без времени — начало дня по Москве', async () => {
    const early = order({
      updatedAt: new Date('2026-12-24T22:00:00Z'),
      approvals: [],
    });
    const { orders } = await build([early]).service.list({
      updatedSince: '2026-12-25',
    });
    expect(orders).toHaveLength(1);
  });

  it('по страницам не теряет заявки с одинаковым временем', async () => {
    const all = ['a', 'b', 'c'].map((id) => order({ id }));
    const { service } = build(all);

    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await service.list({ limit: 1, cursor });
      seen.push(...page.orders.map(({ id }) => id));
      cursor = page.next_cursor ?? undefined;
    } while (cursor);

    expect(seen).toEqual(['a', 'b', 'c']);
  });

  it('непонятная дата — ошибка, а не весь список', async () => {
    await expect(
      build([order()]).service.list({ updatedSince: 'вчера' }),
    ).rejects.toThrow('updatedSince');
  });

  it('у отменённой заявки выплаты нет', async () => {
    const { orders } = await build([
      order({ status: 'CANCELLED' }),
    ]).service.list({});
    expect(orders[0]).toMatchObject({
      cancelled: true,
      status: 'cancelled',
      payout: { share: 0, materials: 0, total: 0 },
    });
  });

  it('принт стоит у своей футболки, а спорный — ни у какой', async () => {
    const items = [
      item({ id: 'black' }),
      item({ id: 'white', color: 'Белый' }),
      item({ id: 'white-2', color: 'Белый' }),
    ];
    const { orders } = await build([
      order({
        tshirtItems: items,
        approvals: [
          approval({ id: 'a1', itemId: null }),
          approval({ id: 'a2', itemId: null, shirtColor: 'Белый' }),
        ],
      }),
    ]).service.list({});

    expect(orders[0].items.map(({ prints }) => prints.length)).toEqual([
      1, 0, 0,
    ]);
  });
});

describe('файлы заявки', () => {
  it('лист, принт по каждой стороне и стикер', async () => {
    const source = await png(0).png().toBuffer();
    const { service } = build(
      [
        order({
          approvals: [
            approval({ sides: { FRONT: PRINT, BACK: PRINT } }),
            // Прошлая версия того же макета: печатать по ней уже нельзя.
            approval({ id: 'old', version: 0 }),
          ],
        }),
      ],
      source,
    );
    const { files } = await service.files('order-1');

    expect(files.map(({ id }) => id)).toEqual([
      'sheet-1',
      'print-appr-1-front',
      'print-appr-1-back',
      'sticker',
    ]);
    expect(files[1]).toMatchObject({
      width_cm: 28.5,
      width_px: 60,
      height_px: 40,
      original: true,
      transparent_background: true,
      url: '/partner/production-orders/order-1/files/print-appr-1-front',
    });
  });

  it('PNG уходит таким, каким его загрузили', async () => {
    const source = await png(0).png().toBuffer();
    const { service } = build([order()], source);

    const file = await service.file('order-1', 'print-appr-1-back');

    expect(file.buffer.equals(source)).toBe(true);
    expect(file.filename).toBe('20261225-356-print-appr-1-back.png');
  });

  it('копия без исходника приходит PNG и честно помечена', async () => {
    const source = await png(1).webp().toBuffer();
    // 60 px на 1 см — 152 точки на дюйм.
    const sides = { BACK: { ...PRINT, widthMm: 10 } };
    const { service } = build(
      [order({ approvals: [approval({ sides })] })],
      source,
      false,
    );

    const [, print] = (await service.files('order-1')).files;
    expect(print).toMatchObject({
      original: false,
      transparent_background: false,
    });

    const { buffer } = await service.file('order-1', 'print-appr-1-back');
    const meta = await sharp(buffer).metadata();
    expect([meta.format, meta.width]).toEqual(['png', 60]);
    // Файл откроется сразу в размере печати.
    expect(meta.density).toBe(152);
  });

  it('приложенный QR доставки идёт ещё одной записью', async () => {
    const { service } = build([
      order({ approvals: [], deliveryQrFile: 'qr-1.pdf', status: 'READY' }),
    ]);

    expect((await service.files('order-1')).files.at(-1)).toEqual({
      id: 'delivery_qr',
      type: 'delivery_qr',
      content_type: 'application/pdf',
      url: '/partner/production-orders/order-1/files/delivery_qr',
    });
    await expect(service.file('order-1', 'delivery_qr')).resolves.toEqual({
      buffer: Buffer.from('qr-1.pdf'),
      contentType: 'application/pdf',
      filename: '20261225-356-delivery_qr.pdf',
    });
  });

  it('чужой файл и чужая заявка — 404', async () => {
    const { service } = build([order()], await png(1).png().toBuffer());

    for (const [id, file] of [
      ['order-1', 'sheet-2'],
      ['order-1', 'print-other-back'],
      ['order-1', '../../.env'],
      // QR не приложен: в списке его нет, и по ссылке тоже.
      ['order-1', 'delivery_qr'],
      ['order-2', 'sticker'],
    ]) {
      await expect(service.file(id, file)).rejects.toThrow(NotFoundException);
    }
  });
});

describe('статус из портала', () => {
  it('меняет заявку и сообщение в Telegram', async () => {
    const { service, apply } = build([order()]);

    await expect(service.setStatus('order-1', 'ready')).resolves.toEqual({
      id: 'order-1',
      number: '20261225-356',
      status: 'ready',
      status_label: 'Готово',
      changed: true,
    });
    expect(apply).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'order-1', status: 'SENT' }),
      'ready',
      'partner-portal',
      { chatId: '-100', messageId: 77 },
    );
  });

  it('повтор того же статуса ничего не пишет', async () => {
    const { service, apply } = build([order({ status: 'READY' })]);

    await expect(service.setStatus('order-1', 'ready')).resolves.toMatchObject({
      status: 'ready',
      changed: false,
    });
    expect(apply).not.toHaveBeenCalled();
  });

  it.each(['PAID', 'SHIPMENT_CREATED', 'DONE', 'CANCELLED'])(
    'закрытую заявку (%s) в работу не вернуть',
    async (status) => {
      const { service, apply } = build([order({ status })]);

      await expect(service.setStatus('order-1', 'not_ready')).rejects.toThrow(
        ConflictException,
      );
      expect(apply).not.toHaveBeenCalled();
    },
  );

  it('принимает только четыре статуса', async () => {
    const errorsFor = (status: string) =>
      validate(Object.assign(new DtoProductionStatus(), { status }));

    for (const status of ['in_progress', 'printed', 'ready', 'not_ready']) {
      expect(await errorsFor(status)).toHaveLength(0);
    }
    for (const status of ['paid', 'problem', 'constructor', '']) {
      expect(await errorsFor(status)).toHaveLength(1);
    }
  });
});
