import { OzonShippedCloseService } from './ozon-shipped-close.service';

/**
 * Сверка с Ozon: закрывает отгруженное и ведёт посылку до покупателя.
 * С октября по декабрь 2026 она ходила вхолостую — выборку занимали
 * заказы удалённого кабинета.
 */
const order = (over: Record<string, unknown> = {}) => ({
  id: 'o1',
  numberOrder: '20261221-235',
  status: 'COMPLETED',
  closedAt: new Date(),
  marketplaceDeliveredAt: null,
  marketplaceShipRequestedAt: null,
  marketplaceShipError: null,
  executorSentAt: null,
  marketplacePostingNumber: 'P-1',
  marketplaceAccountId: 'acc',
  marketplaceTracking: null,
  ...over,
});

const posting = (over: Record<string, unknown> = {}) => ({
  postingNumber: 'P-1',
  status: 'delivering',
  substatus: 'posting_on_way_to_city',
  group: 'in_transit',
  deliveringDate: '2026-12-24T10:00:00Z',
  warehouseId: '1',
  items: [{ offerId: 'eyes-black-M', sku: '6388722144', quantity: 1 }],
  ...over,
});

function build(
  orders: unknown[],
  postings: unknown[],
  accounts = [{ id: 'acc' }],
) {
  const findMany = jest.fn().mockResolvedValue(orders);
  const update = jest.fn().mockResolvedValue({});
  const upsert = jest.fn().mockResolvedValue({});
  const ship = jest.fn().mockResolvedValue('shipped');
  const reportNotAssembled = jest.fn().mockResolvedValue(undefined);
  const prisma = {
    marketplaceAccount: { findMany: jest.fn().mockResolvedValue(accounts) },
    orderPhoto: { findMany, update },
    marketplaceTracking: { upsert },
  };
  const deps: Record<string, unknown> = {
    prisma,
    accounts: { credentials: jest.fn().mockResolvedValue({}) },
    orders: { list: jest.fn().mockResolvedValue({ orders: postings }) },
    metrikaOutbox: { enqueueTransition: jest.fn() },
    autoship: { enabled: true, ship, reportNotAssembled },
  };
  const service = Object.assign(
    Object.create(OzonShippedCloseService.prototype) as OzonShippedCloseService,
    { logger: { log: jest.fn(), warn: jest.fn() }, running: false },
    deps,
  );
  return { service, findMany, update, upsert, ship, reportNotAssembled };
}

describe('посылка Ozon на пути к покупателю', () => {
  it('спрашивает только заказы действующих кабинетов, свежие первыми', async () => {
    const { service, findMany } = build([], []);
    await service.pollOnce();
    const query = findMany.mock.calls[0]![0];
    expect(query.where.marketplaceAccountId).toEqual({ in: ['acc'] });
    expect(query.orderBy).toEqual({ createdAt: 'desc' });
  });

  it('действующих кабинетов нет — и спрашивать не о чем', async () => {
    const { service, findMany } = build([], [], []);
    await service.pollOnce();
    expect(findMany).not.toHaveBeenCalled();
  });

  it('приехала в пункт — запоминает время и что внутри', async () => {
    const { service, upsert } = build(
      [order()],
      [posting({ substatus: 'posting_in_pickup_point' })],
    );
    await service.pollOnce();
    const data = upsert.mock.calls[0]![0].create;
    expect(data).toMatchObject({
      orderId: 'o1',
      stage: 'AT_PICKUP_POINT',
      products: [{ offerId: 'eyes-black-M', sku: '6388722144' }],
    });
    expect(data.arrivedAt).toBeInstanceOf(Date);
    expect(data.shippedAt).toEqual(new Date('2026-12-24T10:00:00Z'));
  });

  it('ничего не изменилось — базу не трогает', async () => {
    const { service, upsert } = build(
      [
        order({
          marketplaceTracking: {
            stage: 'IN_TRANSIT',
            status: 'delivering',
            substatus: 'posting_on_way_to_city',
            shippedAt: new Date(),
            arrivedAt: null,
          },
        }),
      ],
      [posting()],
    );
    await service.pollOnce();
    expect(upsert).not.toHaveBeenCalled();
  });

  it('покупатель забрал — ставит дату получения', async () => {
    const { service, update } = build(
      [order()],
      [posting({ status: 'delivered', group: 'delivered', substatus: null })],
    );
    await service.pollOnce();
    expect(update.mock.calls[0]![0].data.marketplaceDeliveredAt).toBeInstanceOf(
      Date,
    );
  });

  it('задание у исполнителя, а Ozon тогда не ответил — дособирает', async () => {
    const { service, ship } = build(
      [order({ status: 'SENT', closedAt: null, executorSentAt: new Date() })],
      [
        posting({
          status: 'awaiting_packaging',
          substatus: null,
          group: 'to_ship',
          warehouseId: '1020005039002830',
        }),
      ],
    );
    await service.pollOnce();
    expect(ship).toHaveBeenCalledTimes(1);
  });

  it('Ozon принял сборку, но через полчаса не собрал — говорит об этом один раз', async () => {
    const waiting = [
      posting({ status: 'awaiting_packaging', group: 'to_ship' }),
    ];
    const accepted = (minutes: number, error: string | null = null) =>
      order({
        status: 'SENT',
        closedAt: null,
        executorSentAt: new Date(),
        marketplaceShipRequestedAt: new Date(Date.now() - minutes * 60_000),
        marketplaceShipError: error,
      });
    const late = build([accepted(40)], waiting);
    await late.service.pollOnce();
    expect(late.reportNotAssembled).toHaveBeenCalledTimes(1);
    expect(late.ship).not.toHaveBeenCalled();

    for (const quiet of [accepted(5), accepted(40, 'уже сказали')]) {
      const { service, reportNotAssembled } = build([quiet], waiting);
      await service.pollOnce();
      expect(reportNotAssembled).not.toHaveBeenCalled();
    }
  });

  it('без отправки исполнителю заказные футболки не собирает', async () => {
    const waiting = order({ status: 'SENT', closedAt: null });
    const toPack = {
      status: 'awaiting_packaging',
      substatus: null,
      group: 'to_ship',
    };
    const custom = build(
      [waiting],
      [posting({ ...toPack, warehouseId: '1020005039002830' })],
    );
    await custom.service.pollOnce();
    expect(custom.ship).not.toHaveBeenCalled();

    const regular = build([waiting], [posting(toPack)]);
    await regular.service.pollOnce();
    expect(regular.ship).toHaveBeenCalledTimes(1);
  });
});
