import {
  ShippedNoticeService,
  buildShippedNoticeText,
  plannedDeliveryLine,
} from './shipped-notice.service';
import { plannedDeliveryAt } from 'src/ozon-delivery/ozon-json';

function build(rows: Record<string, unknown>[]) {
  const findMany = jest.fn().mockResolvedValue(rows);
  const update = jest
    .fn()
    .mockResolvedValue({ order: { numberOrder: '20261207-001' } });
  const sendToOwner = jest.fn().mockResolvedValue(true);
  const service = new ShippedNoticeService(
    { ozonShipment: { findMany, update } } as never,
    { sendToOwner } as never,
  );
  return { service, findMany, update, sendToOwner };
}

const row = (order: Record<string, unknown>) => ({
  orderId: 'o1',
  postingNumber: '4606Y049P2P0-YYPY',
  // Через неделю: дата в будущем при любом «сегодня».
  plannedDeliveryAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
  order: {
    numberOrder: '20261207-001',
    clientTelegram: null,
    communicationPlatform: 'TELEGRAM',
    urlCommunication: 'https://t.me/anna_photo',
    pickupPointAddress: 'Москва, Лермонтовский проспект, 2 корпус 1',
    recipientPhone: '79991234567',
    ...order,
  },
});

// 7 декабря 2026, 12:00 по Москве.
const NOW = new Date('2026-12-07T09:00:00Z');

describe('«заказ отгружен» — клиенту, как только Ozon принял посылку', () => {
  it('текст: отгружен, номер Ozon, пункт, дата, телефон из заявки, «напишем сами»', () => {
    const text = buildShippedNoticeText(
      {
        numberOrder: '20261207-001',
        postingNumber: '4606Y049P2P0-YYPY',
        pickupPointAddress: 'Москва, Лермонтовский проспект, 2 корпус 1',
        // Так Ozon отдаёт delivery_at: 22:00 по Москве 9 декабря.
        plannedDeliveryAt: new Date('2026-12-09T19:00:00Z'),
        recipientPhone: '8 (999) 123-45-67',
      },
      NOW,
    );
    expect(text).toContain('Ваш заказ отгружен');
    expect(text).toContain('Номер заказа Ozon: `4606Y049P2P0-YYPY`');
    expect(text).not.toContain('20261207-001');
    expect(text).toContain('📍 Москва, Лермонтовский проспект, 2 корпус 1');
    expect(text).toContain('Ориентировочно будет в пункте к 9 декабря (среда)');
    expect(text).toContain('приложении Ozon');
    expect(text).toContain('+7 999 123-45-67, который указан в заявке');
    expect(text).toContain('когда посылка приедет в пункт, мы сами напишем');
  });

  it('без номера Ozon, даты и телефона — всё равно понятно', () => {
    const text = buildShippedNoticeText({ numberOrder: '20261207-001' }, NOW);
    expect(text).toContain('Ваш заказ 20261207-001 отгружен');
    expect(text).not.toContain('🗓');
    expect(text).toContain('на который оформлена доставка');
  });

  it('дату, которая уже прошла, не называем; сегодняшнюю — называем', () => {
    expect(
      plannedDeliveryLine(new Date('2026-12-06T19:00:00Z'), NOW),
    ).toBeNull();
    expect(plannedDeliveryLine(new Date('2026-12-07T19:00:00Z'), NOW)).toBe(
      '🗓 Ориентировочно будет в пункте к 7 декабря (понедельник)',
    );
    expect(plannedDeliveryLine(null, NOW)).toBeNull();
  });

  it('плановая дата берётся из ответа Ozon (delivery_at), а не original_delivery_at', () => {
    expect(
      plannedDeliveryAt({
        original_delivery_at: '2026-12-10T18:00:00Z',
        delivery_at: '2026-12-09T18:00:00Z',
      })?.toISOString(),
    ).toBe('2026-12-09T18:00:00.000Z');
    expect(plannedDeliveryAt({ delivery_at: 'скоро' })).toBeNull();
    expect(plannedDeliveryAt({})).toBeNull();
  });

  it('в очереди — свежеотгруженные в пути, у кого есть Telegram', async () => {
    const { service, findMany } = build([row({})]);
    const items = await service.pending(1);
    expect(items).toHaveLength(1);
    expect(items[0].username).toBe('anna_photo');
    expect(items[0].text).toContain('🗓 Ориентировочно будет в пункте к');
    const calls = findMany.mock.calls as [
      { where: { status: string; shippedAt: { gte: Date } } },
    ][];
    const where = calls[0][0].where;
    expect(where.status).toBe('IN_TRANSIT');
    expect(where.shippedAt.gte).toBeInstanceOf(Date);
    // Сутки, не больше: старую отгрузку «новостью» не шлём.
    expect(Date.now() - where.shippedAt.gte.getTime()).toBeLessThanOrEqual(
      24 * 60 * 60 * 1000 + 1000,
    );
  });

  it('ника нет — помечаем и говорим владельцу', async () => {
    const { service, update, sendToOwner } = build([
      row({ urlCommunication: 'не ник' }),
    ]);
    expect(await service.pending(1)).toEqual([]);
    const calls = update.mock.calls as [{ data: Record<string, unknown> }][];
    expect(calls[0][0].data.shippedNoticeStatus).toBe('not_found');
    expect(sendToOwner).toHaveBeenCalled();
  });

  it('удача и flood — без сообщения владельцу', async () => {
    const { service, sendToOwner } = build([]);
    await service.mark('o1', 'sent');
    await service.mark('o1', 'flood');
    expect(sendToOwner).not.toHaveBeenCalled();
  });
});
