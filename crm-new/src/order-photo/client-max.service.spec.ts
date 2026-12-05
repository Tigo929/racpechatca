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
  ready?: Record<string, unknown>[];
  reviews?: Record<string, unknown>[];
  asked?: string[];
  order?: Record<string, unknown> | null;
}) {
  const findMany = jest
    .fn()
    .mockResolvedValueOnce(opts.greetings ?? [])
    .mockResolvedValueOnce(opts.ready ?? [])
    .mockResolvedValueOnce(opts.reviews ?? []);
  const findUnique = jest.fn().mockResolvedValue(
    opts.order === undefined
      ? {
          numberOrder: '20261205-040',
          communicationPlatform: 'MAX',
          urlCommunication: 'https://max.ru/79990000000',
          note: 'Имя: Анна',
          reviewReminderNotifiedAt: null,
        }
      : opts.order,
  );
  const update = jest.fn().mockResolvedValue({});
  const greeting = { textFor: jest.fn().mockResolvedValue('Привет, Анна!') };
  const messages = { textFor: jest.fn().mockResolvedValue('Заказ готов!') };
  const audience = {
    askedIdentities: jest.fn().mockResolvedValue(new Set(opts.asked ?? [])),
  };
  const service = new ClientMaxService(
    { orderPhoto: { findMany, findUnique, update } } as never,
    greeting as never,
    messages as never,
    audience as never,
  );
  return { service, findMany, findUnique, update, greeting, messages };
}

describe('очередь MAX', () => {
  it('отдаёт приветствие, «готово» и отзыв с текстом и адресом чата', async () => {
    const { service, findMany, messages } = build({
      greetings: [
        {
          id: 'g1',
          numberOrder: '20261205-040',
          note: 'Имя: Анна',
          urlCommunication: 'https://max.ru/79990000000',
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
      reviews: [reviewRow],
    });

    const items = await service.pending(NOW);

    expect(items.map((i) => i.kind)).toEqual(['GREETING', 'READY', 'REVIEW']);
    // Заготовка max.ru/<телефон> — чат ещё искать по номеру.
    expect(items[0]).toMatchObject({ chatUrl: null, name: 'Анна' });
    expect(items[1]).toMatchObject({
      chatUrl: 'https://web.max.ru/360182459',
      text: 'Заказ готов!',
    });
    expect(messages.textFor).toHaveBeenCalledWith('d1', 'READY');
    // Сайт → отзыв на Яндекс Картах, а не ссылка на чат MAX.
    expect(items[2].text).toContain('на Яндекс Картах');
    expect(items[2].text).not.toContain('web.max.ru');

    // Только MAX в каждом отборе.
    const calls = findMany.mock.calls as [{ where: Record<string, unknown> }][];
    for (const [args] of calls) {
      expect(args.where.communicationPlatform).toBe('MAX');
    }
    // Приветствие — только заявке: заказ в работе уже обсуждали.
    expect(calls[0][0].where.status).toBe('LEAD');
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
