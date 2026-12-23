import { ClientReviewService } from './client-review.service';

// Полдень по Москве: ночью очередь молчит, и тесты зависели бы от часа запуска.
jest.useFakeTimers({
  now: new Date('2026-12-10T09:00:00Z'),
  doNotFake: ['nextTick', 'setImmediate'],
});

/**
 * Очередь автоматических просьб об отзыве.
 *
 * Для заказа с площадки это единственная автоматизация, которая вообще
 * возможна: в чат кабинета из фона не напишешь, а в Telegram — можно,
 * если покупатель сам нам написал. Поэтому проверяется именно то, что
 * решает дело: кого очередь берёт, что она отдаёт воркеру и что
 * происходит с заказом после удачи и после отказа.
 */

const delivered = {
  id: 'o1',
  numberOrder: '20261104-001',
  productCategory: 'TSHIRT',
  status: 'SENT',
  deliveryMethod: 'OZON_SELLER',
  sourceOrder: 'OZON',
  sentAt: new Date('2026-11-01T10:00:00Z'),
  clientReviewLeft: false,
  reviewReminderNotifiedAt: null,
  isMarketplacePrint: true,
  marketplaceDeliveredAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
  clientTelegram: '@client_name',
  urlCommunication: '1234-0001-1',
  tshirtItems: [{ marketplaceArticle: 'eyes-black-M' }],
  marketplaceTracking: {
    products: [{ offerId: 'eyes-black-M', sku: '6388722144' }],
  },
};

function build(rows: Record<string, unknown>[], asked: string[] = []) {
  const findMany = jest.fn().mockResolvedValue(rows);
  const updateMany = jest.fn().mockResolvedValue({ count: 0 });
  const update = jest.fn().mockResolvedValue({
    numberOrder: '20261104-001',
    clientTelegram: '@client_name',
    productCategory: 'TSHIRT',
  });
  const sendToOwner = jest.fn().mockResolvedValue(true);
  // Кому про отзыв уже писали — отдельный сервис: очередь только
  // просеивает своих кандидатов его набором.
  const audience = {
    askedIdentities: jest.fn().mockResolvedValue(new Set(asked)),
  };
  const service = new ClientReviewService(
    { orderPhoto: { findMany, update, updateMany } } as never,
    { sendToOwner } as never,
    audience as never,
  );
  return { service, findMany, update, updateMany, sendToOwner };
}

describe('просьба об отзыве уходит клиенту сама', () => {
  it('выкупленный заказ с Telegram попадает в очередь с готовым текстом', async () => {
    const { service } = build([delivered]);

    const items = await service.pending(5);

    expect(items).toHaveLength(1);
    expect(items[0]!.username).toBe('client_name');
    // Текст собирает CRM — тот же, что она даёт владельцу для ручной
    // отправки. Воркер ничего не придумывает. Ссылка — на тот товар,
    // который человек купил.
    expect(items[0]!.text).toContain('Как вам футболка с глазами');
    expect(items[0]!.text).toContain('https://www.ozon.ru/product/6388722144/');
  });

  // Просьба владельца 23.12.2026: все заказные футболки с Ozon, не только «Глаза».
  it.each(['papa-black-L', 'ПАПА-black-XL', 'customer-black-1-XL'])(
    '%s: просим через 30 минут после получения, не раньше',
    async (article) => {
      const received = new Date('2026-12-26T09:00:00Z');
      const { service } = build([
        {
          ...delivered,
          marketplaceDeliveredAt: received,
          tshirtItems: [{ marketplaceArticle: article }],
          marketplaceTracking: {
            products: [{ offerId: article, sku: '6388701925' }],
          },
        },
      ]);
      const after = (minutes: number) =>
        service.pending(5, new Date(received.getTime() + minutes * 60_000));
      expect(await after(29)).toEqual([]);
      const [ask] = await after(31);
      expect(ask!.text).toContain('/product/6388701925/');
    },
  );

  it('три футболки тремя заказами — одно сообщение со всеми товарами', async () => {
    const papa = {
      ...delivered,
      id: 'o2',
      clientTelegram: 'https://t.me/Client_Name',
      tshirtItems: [{ marketplaceArticle: 'papa-black-XL' }],
      marketplaceTracking: {
        products: [{ offerId: 'papa-black-XL', sku: '6388701925' }],
      },
    };
    const { service } = build([delivered, papa]);
    const items = await service.pending(5);
    expect(items).toHaveLength(1);
    expect(items[0]!.text).toContain('/product/6388722144/');
    expect(items[0]!.text).toContain('/product/6388701925/');
  });

  it('отправили — остальные полученные заказы этого человека тоже закрыты', async () => {
    const { service, update, updateMany } = build([
      { id: 'o2', clientTelegram: 't.me/client_name' },
      { id: 'o3', clientTelegram: '@someone_else' },
    ]);
    update.mockResolvedValue({
      numberOrder: '20261104-001',
      clientTelegram: '@client_name',
      productCategory: 'TSHIRT',
      isMarketplacePrint: true,
    });
    await service.mark('o1', 'sent');
    expect(updateMany.mock.calls[0]![0].where).toEqual({ id: { in: ['o2'] } });
  });

  it('ночью молчит, утром пишет', async () => {
    const { service } = build([
      {
        ...delivered,
        marketplaceDeliveredAt: new Date('2026-12-10T18:00:00Z'),
      },
    ]);
    expect(await service.pending(5, new Date('2026-12-10T20:00:00Z'))).toEqual(
      [],
    );
    expect(
      await service.pending(5, new Date('2026-12-11T06:05:00Z')),
    ).toHaveLength(1);
  });

  it('футболка в производстве в очередь не попадает (жалоба 23.12.2026)', async () => {
    const { service } = build([
      {
        ...delivered,
        isMarketplacePrint: false,
        marketplaceDeliveredAt: null,
        sourceOrder: 'WEBSITE',
        status: 'SENT',
        deliveryMethod: 'OZON_PVZ',
        sentAt: new Date('2026-12-05T09:00:00Z'),
      },
    ]);
    expect(await service.pending(5)).toEqual([]);
  });

  it('повторный заказ клиента, которому уже писали, в очередь не попадает', async () => {
    /*
     * Он заказал второй раз. Отзыв (или просьба) закреплён за человеком,
     * а не за покупкой: отметка стоит на прошлом заказе, узнаём его по
     * нику. Без этого постоянный заказчик получал просьбу после каждой
     * покупки — первый раз вежливость, третий выглядит как рассылка.
     */
    const { service } = build([delivered], ['tg:client_name#eyes']);

    expect(await service.pending(5)).toHaveLength(0);
  });

  it('про «Папу» спрашивали — про «Глаза» спросить можно: это другой товар', async () => {
    const { service } = build(
      [delivered],
      ['tg:client_name', 'tg:client_name#papa'],
    );
    expect(await service.pending(5)).toHaveLength(1);
  });

  it('не выкупленный заказ не берём: товара у человека нет', async () => {
    /*
      «Как вам футболка» человеку, который её ещё не получил, — худшее,
      что можно написать. Дату выкупа ставит сверка с площадкой, и до неё
      просить не о чем.
    */
    const { service } = build([{ ...delivered, marketplaceDeliveredAt: null }]);
    expect(await service.pending(5)).toEqual([]);
  });

  it('непригодная запись Telegram не уходит воркеру, а отдаётся человеку', async () => {
    // Пробовать нечего: ника из такой записи не выходит.
    const { service, update } = build([
      { ...delivered, clientTelegram: 'не ник' },
    ]);

    expect(await service.pending(5)).toEqual([]);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ reviewRequestStatus: 'not_found' }),
      }),
    );
  });

  it('удача закрывает вопрос и сообщает владельцу', async () => {
    const { service, update, sendToOwner } = build([]);

    await service.mark('o1', 'sent');

    const data = update.mock.calls[0]![0].data as Record<string, unknown>;
    expect(data.reviewRequestStatus).toBe('sent');
    expect(data.reviewRequestSentBy).toBe('auto');
    expect(data.reviewRequestSentAt).toBeInstanceOf(Date);
    // Отметка о напоминании — чтобы владельцу не предложили отправить
    // то же сообщение второй раз.
    expect(data.reviewReminderNotifiedAt).toBeInstanceOf(Date);
    expect(sendToOwner).toHaveBeenCalled();
  });

  it('отказ ничего не закрывает — просьбу отправит человек', async () => {
    const { service, update, sendToOwner } = build([]);

    await service.mark('o1', 'privacy');

    const data = update.mock.calls[0]![0].data as Record<string, unknown>;
    expect(data.reviewRequestStatus).toBe('privacy');
    expect(data.reviewRequestSentAt).toBeUndefined();
    expect(data.reviewReminderNotifiedAt).toBeUndefined();
    // Отдельного сообщения об отказе нет: заказ попадёт в обычное
    // напоминание владельцу вместе с причиной.
    expect(sendToOwner).not.toHaveBeenCalled();
  });

  it('очередь спрашивает только заказы с записанным Telegram', async () => {
    // Иначе воркеру достанутся заказы, писать по которым некуда, и
    // очередь встанет колом на них.
    const { service, findMany } = build([]);
    await service.pending(5);
    const where = findMany.mock.calls[0]![0].where;
    expect(where.AND[0]).toEqual({
      OR: [
        { clientTelegram: { not: null } },
        {
          communicationPlatform: 'TELEGRAM',
          urlCommunication: { not: '' },
        },
      ],
    });
    // И только те, кто заказ получил: остальные раньше занимали выборку.
    expect(JSON.stringify(where.AND[1])).toContain('marketplaceDeliveredAt');
    expect(where).toMatchObject({
      clientReviewLeft: false,
      reviewRequestSentAt: null,
    });
  });
});

describe('Telegram клиента только в ссылке для связи (заказ 20261123-173)', () => {
  const pickedUp = {
    ...delivered,
    id: 'o173',
    numberOrder: '20261123-173',
    productCategory: 'PHOTO',
    deliveryMethod: 'OZON_PVZ',
    sourceOrder: 'WEBSITE',
    isMarketplacePrint: false,
    marketplaceDeliveredAt: null,
    clientTelegram: null,
    communicationPlatform: 'TELEGRAM',
    urlCommunication: 'https://t.me/lerzx_x',
    pickedUpAt: new Date(Date.now() - 60 * 60 * 1000),
    ozonShipment: { status: 'DELIVERED' },
  };

  it('забрал посылку Ozon — просьба уходит сама, со ссылкой на Яндекс Карты', async () => {
    const { service } = build([pickedUp]);
    const items = await service.pending(5);
    expect(items).toHaveLength(1);
    expect(items[0]!.username).toBe('lerzx_x');
    expect(items[0]!.text).toContain('yandex.ru/maps');
  });

  it('с Авито — ссылка на отзыв на Авито', async () => {
    const { service } = build([{ ...pickedUp, sourceOrder: 'AVITO' }]);
    const items = await service.pending(5);
    expect(items[0]!.text).toContain('avito.ru');
  });

  it('переписка в MAX — сама не уходит (в MAX из фона не написать)', async () => {
    const { service } = build([
      {
        ...pickedUp,
        communicationPlatform: 'MAX',
        urlCommunication: 'https://web.max.ru/311297094',
      },
    ]);
    expect(await service.pending(5)).toHaveLength(0);
  });
});

describe('ранний заказ не закрывает очередь', () => {
  it('воркер просит один — получает первый, кому уже пора, а не пустоту', async () => {
    const tooEarly = {
      ...delivered,
      id: 'early',
      numberOrder: '20261129-001',
      isMarketplacePrint: false,
      marketplaceDeliveredAt: null,
      deliveryMethod: 'OZON_PVZ',
      sourceOrder: 'WEBSITE',
      pickedUpAt: null,
      sentAt: new Date(),
      ozonShipment: { status: 'IN_TRANSIT' },
    };
    const { service, findMany } = build([tooEarly, delivered]);
    const items = await service.pending(1);
    expect(items.map((i) => i.id)).toEqual(['o1']);
    expect(findMany.mock.calls[0]![0].take).toBeGreaterThan(1);
  });
});

describe('давние заказы автоматика не трогает', () => {
  it('получил три недели назад — сама не пишет, это решает владелец', async () => {
    const old = {
      ...delivered,
      marketplaceDeliveredAt: new Date(Date.now() - 21 * 24 * 60 * 60 * 1000),
    };
    const { service } = build([old]);
    expect(await service.pending(5)).toHaveLength(0);
  });
});

describe('владелец сам поставил давний заказ в очередь', () => {
  it('срок не проверяется — просьба уходит, со ссылкой на Яндекс Карты', async () => {
    const old = {
      ...delivered,
      id: 'q1',
      isMarketplacePrint: false,
      marketplaceDeliveredAt: null,
      sourceOrder: 'WEBSITE',
      deliveryMethod: 'PICKUP',
      productCategory: 'PHOTO',
      sentAt: new Date(Date.now() - 20 * 24 * 60 * 60 * 1000),
      reviewReminderNotifiedAt: new Date(Date.now() - 19 * 24 * 60 * 60 * 1000),
      reviewRequestStatus: 'queued',
    };
    const { service } = build([old]);
    const items = await service.pending(1);
    expect(items.map((i) => i.id)).toEqual(['q1']);
    expect(items[0]!.text).toContain('yandex.ru/maps');
  });
});
