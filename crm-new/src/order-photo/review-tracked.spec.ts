import {
  EnumDeliveryMethod,
  EnumProductCategory,
  EnumStatus,
} from 'src/generated/prisma/enums';
import {
  isReceiptCheckDue,
  isReviewReminderEligible,
  reviewDueAt,
} from './review-reminder-rules';

const day = 24 * 60 * 60 * 1000;
const now = new Date('2026-11-26T12:00:00Z');
const base = {
  productCategory: EnumProductCategory.PHOTO,
  status: EnumStatus.SENT,
  deliveryMethod: EnumDeliveryMethod.OZON_PVZ,
  clientReviewLeft: false,
  reviewReminderNotifiedAt: null,
  sentAt: new Date(now.getTime() - 5 * day),
  isMarketplacePrint: false,
  ozonShipment: { status: 'AT_PICKUP_POINT' },
  pickedUpAt: null as Date | null,
};

describe('отзыв по своему отправлению Ozon', () => {
  it('пока клиент не забрал — не просим, даже если 3,5 дня прошло', () => {
    expect(isReviewReminderEligible(base, now)).toBe(false);
  });

  it('забрал только что — ждём 30 минут', () => {
    const pickedUpAt = new Date(now.getTime() - 10 * 60_000);
    expect(isReviewReminderEligible({ ...base, pickedUpAt }, now)).toBe(false);
  });

  it('забрал полчаса назад — просим', () => {
    const pickedUpAt = new Date(now.getTime() - 31 * 60_000);
    expect(isReviewReminderEligible({ ...base, pickedUpAt }, now)).toBe(true);
    expect(reviewDueAt({ ...base, pickedUpAt })).toEqual(
      new Date(pickedUpAt.getTime() + 30 * 60_000),
    );
  });

  it('Ozon не сказал «забрал» — не просим и через месяц', () => {
    // Посылка может лежать в пункте или ехать обратно. Раньше через 14 дней
    // просьба уходила вслепую — и тем, кто заказ так и не получил.
    for (const status of ['IN_TRANSIT', 'AT_PICKUP_POINT', 'RETURNED']) {
      const order = {
        ...base,
        ozonShipment: { status },
        sentAt: new Date(now.getTime() - 28 * day),
      };
      expect(isReviewReminderEligible(order, now)).toBe(false);
      expect(isReceiptCheckDue(order, now)).toBe(false);
    }
  });

  it('посылки в Ozon нет — клиенту не пишем, через неделю спросим владельца', () => {
    for (const ozonShipment of [null, { status: 'CANCELLED' }]) {
      const order = {
        ...base,
        ozonShipment,
        sentAt: new Date(now.getTime() - 8 * day),
      };
      expect(isReviewReminderEligible(order, now)).toBe(false);
      expect(isReceiptCheckDue(order, now)).toBe(true);
    }
  });
});
