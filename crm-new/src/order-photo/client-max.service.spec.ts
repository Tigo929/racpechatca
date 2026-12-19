import { ClientMaxService } from './client-max.service';
import { isMaxLink, maxChatUrl, maxLinkNoteLine } from './max-chat';

/**
 * Очередь MAX: кому и что написать руками из web.max.ru и что CRM
 * запоминает после отправки. Проверяется то, от чего зависит, получит ли
 * клиент сообщение один раз: отбор, текст, адрес чата и отметки.
 */

const NOW = new Date('2026-12-05T12:00:00Z');
const HOUR = 60 * 60 * 1000;

describe('адрес чата MAX', () => {
  it('настоящий чат web.max.ru/<число> узнаётся', () => {
    expect(maxChatUrl('https://web.max.ru/402452676')).toBe(
      'https://web.max.ru/402452676',
    );
    expect(maxChatUrl(' https://web.max.ru/-68745/ ')).toBe(
      'https://web.max.ru/-68745',
    );
  });

  it('заготовка max.ru/<телефон> чатом не считается', () => {
    expect(maxChatUrl('https://max.ru/79991234567')).toBeNull();
    expect(maxChatUrl('https://t.me/someone')).toBeNull();
    expect(maxChatUrl(null)).toBeNull();
    expect(isMaxLink('https://max.ru/79991234567')).toBe(true);
    expect(isMaxLink('https://web.max.ru/1234')).toBe(true);
    expect(isMaxLink('https://www.avito.ru/x')).toBe(false);
  });

  it('строка в примечание называет прежнюю ссылку', () => {
    expect(maxLinkNoteLine('https://max.ru/7999', NOW)).toBe(
      '🔗 Чат MAX привязан 05.12.2026 по номеру заказа (было: https://max.ru/7999)',
    );
    expect(maxLinkNoteLine(null, NOW)).toBe(
      '🔗 Чат MAX привязан 05.12.2026 по номеру заказа',
    );
  });
});

const reviewRow = {
  id: 'r1',
  numberOrder: '20261201-010',
  note: 'Имя: Анна',
  urlCommunication: 'https://web.max.ru/55511122',
  communicationPlatform: 'MAX',
  clientTelegram: null,
  recipientPhone: null,
  productCategory: 'PHOTO',
  status: 'SENT',
  deliveryMethod: 'PICKUP',
  sourceOrder: 'WEBSITE',
  sentAt: new Date(NOW.getTime() - 30 * HOUR),
  clientReviewLeft: false,
  isMarketplacePrint: false,
  marketplaceDeliveredAt: null,
  pickedUpAt: null,
  ozonShipment: null,
};

/** Что ушло в базу первым обновлением. */
function dataOf(update: jest.Mock): Record<string, unknown> {
  const calls = update.mock.calls as [{ data: Record<string, unknown> }][];
  return calls[0][0].data;
}

function build(opts: {
  greetings?: Record<string, unknown>[];
  confirmations?: Record<string, unknown>[];
  ready?: Record<string, unknown>[];
  shipped?: Record<string, unknown>[];
  arrivals?: Record<string, unknown>[];
  reviews?: Record<string, unknown>[];
  asked?: string[];
  order?: Record<string, unknown> | null;
}) {
  // Порядок отборов заказов: приветствие, подтверждение, «готово», отзыв.
  const findMany = jest
    .fn()
    .mockResolvedValueOnce(opts.greetings ?? [])
    .mockResolvedValueOnce(opts.confirmations ?? [])
    .mockResolvedValueOnce(opts.ready ?? [])
    .mockResolvedValueOnce(opts.reviews ?? []);
  // «Отгружен» и «посылка в пункте» — по отправлениям Ozon, в этом порядке.
  const shipmentFindMany = jest
    .fn()
    .mockResolvedValueOnce(opts.shipped ?? [])
    .mockResolvedValueOnce(opts.arrivals ?? []);
  const findUnique = jest.fn().mockResolvedValue(
    opts.order === undefined
      ? {
          numberOrder: '20261205-040',
          communicationPlatform: 'MAX',
          urlCommunication: 'https://max.ru/79990000000',
          note: 'Имя: Анна',
          reviewReminderNotifiedAt: null,
          ozonShipment: { id: 's1' },
        }
      : opts.order,
  );
  const update = jest.fn().mockResolvedValue({});
  const greeting = { textFor: jest.fn().mockResolvedValue('Привет, Анна!') };
  const messages = {
    rememberAsked: jest.fn().mockResolvedValue(undefined),
    textFor: jest.fn((_id: string, kind: string) =>
      Promise.resolve(kind === 'READY' ? 'Заказ готов!' : 'Заказ подтверждён!'),
    ),
  };
  const audience = {
    askedIdentities: jest.fn().mockResolvedValue(new Set(opts.asked ?? [])),
  };
  const service = new ClientMaxService(
    {
      orderPhoto: { findMany, findUnique, update },
      ozonShipment: { findMany: shipmentFindMany },
    } as never,
    greeting as never,
    messages as never,
    audience as never,
  );
  return {
    service,
    findMany,
    shipmentFindMany,
    findUnique,
    update,
    greeting,
    messages,
  };
}

describe('очередь MAX', () => {
  it('отдаёт все поводы по жизни заказа с текстом и адресом чата', async () => {
    const { service, findMany, shipmentFindMany, messages } = build({
      greetings: [
        {
          id: 'g1',
          numberOrder: '20261205-040',
          note: 'Имя: Анна',
          urlCommunication: 'https://max.ru/79990000000',
        },
      ],
      confirmations: [
        {
          id: 'c1',
          numberOrder: '20261205-036',
          note: null,
          urlCommunication: 'https://web.max.ru/111222',
        },
      ],
      ready: [
        {
          id: 'd1',
          numberOrder: '20261204-033',
          note: null,
          urlCommunication: 'https://web.max.ru/360182459',
        },
      ],
      shipped: [
        {
          postingNumber: '0123456789-0002-1',
          plannedDeliveryAt: new Date('2026-12-08T19:00:00Z'),
          order: {
            id: 's1',
            numberOrder: '20261204-031',
            note: 'Имя: Елена',
            urlCommunication: 'https://web.max.ru/555666',
            pickupPointAddress: 'Москва, Сиреневый бульвар, 4/1',
            recipientPhone: '79991234567',
          },
        },
      ],
      arrivals: [
        {
          postingNumber: '0123456789-0001-1',
          order: {
            id: 'a1',
            numberOrder: '20261201-008',
            note: 'Имя: Ольга',
            urlCommunication: 'https://web.max.ru/333444',
            pickupPointAddress: 'Москва, Первомайская улица, 128а',
            pickupPointSchedule: 'ежедневно 10–22',
          },
        },
      ],
      reviews: [reviewRow],
    });

    const items = await service.pending(NOW);

    expect(items.map((i) => i.kind)).toEqual([
      'GREETING',
      'CONFIRMATION',
      'READY',
      'SHIPPED',
      'ARRIVAL',
      'REVIEW',
    ]);
    // Заготовка max.ru/<телефон> — чат ещё искать по номеру.
    expect(items[0]).toMatchObject({ chatUrl: null, name: 'Анна' });
    expect(items[1]).toMatchObject({ text: 'Заказ подтверждён!' });
    expect(messages.textFor).toHaveBeenCalledWith('c1', 'CONFIRMATION');
    expect(items[2]).toMatchObject({
      chatUrl: 'https://web.max.ru/360182459',
      text: 'Заказ готов!',
    });
    expect(messages.textFor).toHaveBeenCalledWith('d1', 'READY');
    // «Отгружен»: номер Ozon, плановая дата, телефон из заявки, без разметки.
    expect(items[3]).toMatchObject({ id: 's1', name: 'Елена' });
    expect(items[3].text).toContain('Ваш заказ отгружен');
    expect(items[3].text).toContain('0123456789-0002-1');
    expect(items[3].text).toContain('к 8 декабря (вторник)');
    expect(items[3].text).toContain('+7 999 123-45-67');
    expect(items[3].text).not.toContain('`');
    // «Посылка в пункте»: номер Ozon и адрес, без разметки Telegram.
    expect(items[4]).toMatchObject({ id: 'a1', name: 'Ольга' });
    expect(items[4].text).toContain('0123456789-0001-1');
    expect(items[4].text).toContain('Первомайская улица, 128а');
    expect(items[4].text).not.toContain('`');
    // Сайт → отзыв на Яндекс Картах, а не ссылка на чат MAX.
    expect(items[5].text).toContain('на Яндекс Картах');
    expect(items[5].text).not.toContain('web.max.ru');

    // Только MAX в каждом отборе.
    const calls = findMany.mock.calls as [{ where: Record<string, unknown> }][];
    for (const [args] of calls) {
      expect(args.where.communicationPlatform).toBe('MAX');
    }
    // Приветствие — только заявке: заказ в работе уже обсуждали.
    expect(calls[0][0].where.status).toBe('LEAD');
    // Подтверждение — только заказу в работе, ещё не получившему его.
    expect(calls[1][0].where).toMatchObject({
      invoiceSentAt: null,
      invoiceStatus: null,
      totalOrder: { gt: 0 },
    });
    const shipmentCalls = shipmentFindMany.mock.calls as [
      { where: Record<string, unknown> & { order: Record<string, unknown> } },
    ][];
    // «Отгружен» — только пока посылка в пути и ещё без отметки.
    expect(shipmentCalls[0][0].where).toMatchObject({
      status: 'IN_TRANSIT',
      shippedNoticeStatus: null,
    });
    expect(shipmentCalls[0][0].where.order.communicationPlatform).toBe('MAX');
    expect(shipmentCalls[1][0].where.order.communicationPlatform).toBe('MAX');
    expect(shipmentCalls[1][0].where.arrivalNoticeStatus).toBeNull();
  });

  it('отзыв не просим раньше срока и у того, кого уже спрашивали', async () => {
    const early = {
      ...reviewRow,
      id: 'r2',
      sentAt: new Date(NOW.getTime() - 2 * HOUR),
    };
    const { service } = build({ reviews: [early] });
    expect(await service.pending(NOW)).toEqual([]);

    const askedBefore = build({
      reviews: [reviewRow],
      // Тот же пользователь MAX уже получал просьбу по прошлому заказу.
      asked: ['maxid:55511122'],
    });
    expect(await askedBefore.service.pending(NOW)).toEqual([]);
  });

  it('давно пора — значит, поздно: такой отзыв не отдаём', async () => {
    const stale = {
      ...reviewRow,
      sentAt: new Date(NOW.getTime() - 10 * 24 * HOUR),
    };
    const { service } = build({ reviews: [stale] });
    expect(await service.pending(NOW)).toEqual([]);
  });
});

describe('отметка после отправки в MAX', () => {
  it('приветствие: ставит отметку и записывает найденный чат с примечанием', async () => {
    const { service, update } = build({});

    const result = await service.mark(
      'g1',
      'GREETING',
      'sent',
      'https://web.max.ru/777',
      NOW,
    );

    expect(result).toEqual({ numberOrder: '20261205-040', linked: true });
    const data = dataOf(update);
    expect(data.clientGreetedAt).toEqual(NOW);
    expect(data.clientGreetStatus).toBe('sent');
    expect(data.urlCommunication).toBe('https://web.max.ru/777');
    expect(data.note).toBe(
      'Имя: Анна\n🔗 Чат MAX привязан 05.12.2026 по номеру заказа (было: https://max.ru/79990000000)',
    );
  });

  it('«готово»: своя отметка, остальное не трогает', async () => {
    const { service, update } = build({});
    await service.mark('d1', 'READY', 'sent', null, NOW);
    const data = dataOf(update);
    expect(data).toEqual({
      clientReadyNotifiedAt: NOW,
      clientReadyStatus: 'sent',
    });
  });

  it('отзыв: отправлено — закрывает и напоминание владельцу', async () => {
    const { service, update } = build({});
    await service.mark('r1', 'REVIEW', 'sent', null, NOW);
    expect(dataOf(update)).toEqual({
      reviewRequestStatus: 'sent',
      reviewRequestSentAt: NOW,
      reviewRequestSentBy: 'max',
      reviewReminderNotifiedAt: NOW,
    });
  });

  it('отзыв: чат не нашёлся — только итог, без «отправлено»', async () => {
    const { service, update } = build({});
    await service.mark('r1', 'REVIEW', 'not_found', null, NOW);
    expect(dataOf(update)).toEqual({
      reviewRequestStatus: 'not_found',
    });
  });

  it('подтверждение: те же поля, что у счёта в Telegram', async () => {
    const { service, update } = build({});
    await service.mark('c1', 'CONFIRMATION', 'sent', null, NOW);
    expect(dataOf(update)).toEqual({
      invoiceStatus: 'sent',
      invoiceSentAt: NOW,
    });
  });

  it('«посылка в пункте»: отметка в отправлении Ozon', async () => {
    const { service, update } = build({});
    await service.mark('a1', 'ARRIVAL', 'sent', null, NOW);
    expect(dataOf(update)).toEqual({
      ozonShipment: {
        update: { arrivalNoticeStatus: 'sent', arrivalNoticeAt: NOW },
      },
    });
  });

  it('«отгружен»: отметка в отправлении Ozon', async () => {
    const { service, update } = build({});
    await service.mark('s1', 'SHIPPED', 'sent', null, NOW);
    expect(dataOf(update)).toEqual({
      ozonShipment: {
        update: { shippedNoticeStatus: 'sent', shippedNoticeAt: NOW },
      },
    });
  });

  it('«посылка в пункте» без отправления Ozon — отказ', async () => {
    const noShipment = build({
      order: {
        numberOrder: '20261205-040',
        communicationPlatform: 'MAX',
        urlCommunication: 'https://web.max.ru/1',
        note: null,
        reviewReminderNotifiedAt: null,
        ozonShipment: null,
      },
    });
    await expect(
      noShipment.service.mark('x', 'ARRIVAL', 'sent'),
    ).rejects.toThrow('нет отправления Ozon');
    expect(noShipment.update).not.toHaveBeenCalled();
  });

  it('не MAX и кривой адрес — отказ, в базу ничего не пишется', async () => {
    const tg = build({
      order: {
        numberOrder: '20261205-041',
        communicationPlatform: 'TELEGRAM',
        urlCommunication: 'https://t.me/x',
        note: null,
        reviewReminderNotifiedAt: null,
      },
    });
    await expect(tg.service.mark('x', 'READY', 'sent')).rejects.toThrow(
      'связь не через MAX',
    );
    expect(tg.update).not.toHaveBeenCalled();

    const bad = build({});
    await expect(
      bad.service.mark('x', 'READY', 'sent', 'https://max.ru/7999'),
    ).rejects.toThrow('web.max.ru');
    expect(bad.update).not.toHaveBeenCalled();
  });
});
