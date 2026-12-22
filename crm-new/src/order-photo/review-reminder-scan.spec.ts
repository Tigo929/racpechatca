import { ReviewReminderService } from './review-reminder.service';

/** Кого и как напоминание владельцу зовёт просить отзыв. */
const day = 24 * 60 * 60 * 1000;
const NOON = new Date('2026-12-23T09:00:00Z');

const order = (over: Record<string, unknown> = {}) => ({
  id: 'o1',
  numberOrder: '20261215-133',
  productCategory: 'TSHIRT',
  sourceOrder: 'WEBSITE',
  status: 'PAID',
  deliveryMethod: 'OZON_PVZ',
  sentAt: new Date(NOON.getTime() - 6 * day),
  closedAt: new Date(NOON.getTime() - 3 * day),
  pickedUpAt: new Date(NOON.getTime() - day),
  ozonShipment: { status: 'DELIVERED' },
  isMarketplacePrint: false,
  marketplaceDeliveredAt: null,
  clientReviewLeft: false,
  reviewReminderNotifiedAt: null,
  reviewRequestStatus: null,
  communicationPlatform: 'MAX',
  urlCommunication: 'https://web.max.ru/1',
  clientTelegram: null,
  tshirtItems: [],
  marketplaceTracking: null,
  ...over,
});

function build(orders: unknown[]) {
  const findMany = jest.fn().mockResolvedValue(orders);
  const update = jest.fn().mockResolvedValue({});
  const send = jest.fn().mockResolvedValue(true);
  const service = new ReviewReminderService(
    { orderPhoto: { findMany, update } } as never,
    { sendReviewReminder: send } as never,
    { askedIdentities: jest.fn().mockResolvedValue(new Set()) } as never,
  );
  return { service, findMany, update, send };
}

describe('напоминание владельцу об отзыве', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOON, doNotFake: ['nextTick', 'setImmediate'] });
  });
  afterEach(() => jest.useRealTimers());

  it('клиент забрал посылку — напоминает и пишет, когда получил', async () => {
    const { service, send, update } = build([order()]);
    await service.scanAndNotify();
    expect(send.mock.calls[0]![0]).toContain('Пора попросить отзыв');
    expect(send.mock.calls[0]![0]).toContain('Клиент получил:');
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('футболка в производстве — молчит (жалоба 23.12.2026)', async () => {
    const { service, send } = build([
      order({
        status: 'SENT',
        closedAt: null,
        pickedUpAt: null,
        ozonShipment: null,
      }),
    ]);
    await service.scanAndNotify();
    expect(send).not.toHaveBeenCalled();
  });

  it('доставка без отслеживания — просит сначала проверить', async () => {
    const { service, send } = build([
      order({
        productCategory: 'CANVAS',
        deliveryMethod: 'PRODUCTION_MSK',
        closedAt: new Date(NOON.getTime() - 8 * day),
        pickedUpAt: null,
        ozonShipment: null,
      }),
    ]);
    await service.scanAndNotify();
    expect(send.mock.calls[0]![0]).toContain('Проверьте, получил ли клиент');
  });

  it('ночью не зовёт писать клиенту', async () => {
    jest.setSystemTime(new Date('2026-12-23T23:00:00Z'));
    const { service, findMany } = build([order()]);
    await service.scanAndNotify();
    expect(findMany).not.toHaveBeenCalled();
  });
});
