import { MarketplaceArrivalService } from './marketplace-arrival.service';

const NOON = new Date('2026-12-26T09:00:00Z');

const row = (
  orderId: string,
  clientTelegram: string,
  offerId = 'eyes-black-M',
) => ({
  orderId,
  products: [{ offerId, sku: '6388722144' }],
  order: {
    numberOrder: `20261221-${orderId}`,
    marketplaceOrderNumber: `0189-${orderId}`,
    clientTelegram,
  },
});

function build(rows: ReturnType<typeof row>[]) {
  const findMany = jest.fn().mockResolvedValue(rows);
  const updateMany = jest.fn().mockResolvedValue({ count: 1 });
  const findUnique = jest.fn(({ where }: { where: { orderId: string } }) =>
    Promise.resolve(rows.find((r) => r.orderId === where.orderId) ?? null),
  );
  const sendToOwner = jest.fn().mockResolvedValue(true);
  const service = new MarketplaceArrivalService(
    { marketplaceTracking: { findMany, updateMany, findUnique } } as never,
    { sendToOwner } as never,
  );
  return { service, findMany, updateMany, sendToOwner };
}

describe('«заказ с Ozon приехал в пункт» — покупателю в Telegram', () => {
  it('готовый текст с товаром и номером заказа Ozon', async () => {
    const { service } = build([row('235', '@buyer')]);
    const [item] = await service.pending(5, NOON);
    expect(item).toMatchObject({ id: '235', username: 'buyer' });
    expect(item!.text).toContain('Футболка с глазами — заказ `0189-235`');
    // По номеру или телефону в пункте Ozon не выдают — только код.
    expect(item!.text).toContain('код для получения — в приложении Ozon');
  });

  it('несколько посылок одного человека — одно сообщение, и отметка у всех', async () => {
    const rows = [
      row('236', '@buyer'),
      row('237', 'https://t.me/Buyer', 'papa-black-L'),
      row('261', '@other'),
    ];
    const { service, updateMany } = build(rows);
    const items = await service.pending(5, NOON);
    expect(items.map((i) => i.username)).toEqual(['buyer', 'other']);
    expect(items[0]!.text).toContain('`0189-236`');
    expect(items[0]!.text).toContain('`0189-237`');

    expect(await service.mark('236', 'sent', NOON)).toBe(true);
    expect(updateMany.mock.calls[0]![0].where).toEqual({
      orderId: { in: ['236', '237'] },
    });
  });

  it('ночью не пишет', async () => {
    const { service, findMany } = build([row('235', '@buyer')]);
    expect(await service.pending(5, new Date('2026-12-26T21:00:00Z'))).toEqual(
      [],
    );
    expect(findMany).not.toHaveBeenCalled();
  });

  it('берёт только тех, кто ждёт в пункте и ещё не забрал', async () => {
    const { service, findMany } = build([]);
    await service.pending(5, NOON);
    expect(findMany.mock.calls[0]![0].where).toMatchObject({
      stage: 'AT_PICKUP_POINT',
      order: { marketplaceDeliveredAt: null, clientTelegram: { not: null } },
    });
  });

  it('не дошло — зовём владельца; «подожди» от Telegram — молча повторим', async () => {
    const { service, sendToOwner } = build([row('235', '@buyer')]);
    await service.mark('235', 'flood', NOON);
    expect(sendToOwner).not.toHaveBeenCalled();
    await service.mark('235', 'privacy', NOON);
    expect(sendToOwner).toHaveBeenCalledTimes(1);
  });

  it('своя посылка — не наша очередь', async () => {
    const { service, updateMany } = build([]);
    expect(await service.mark('own', 'sent', NOON)).toBe(false);
    expect(updateMany).not.toHaveBeenCalled();
  });
});
