import { buildReviewRequestText } from './review-reminder.service';
import {
  clientReceivedAt,
  isClientQuietTime,
  isReceiptCheckDue,
  isReviewReminderEligible,
} from './review-reminder-rules';

describe('review reminder message', () => {
  it('uses a clean Avito review link and promises the gift', () => {
    const text = buildReviewRequestText();

    expect(text).toContain('https://www.avito.ru/user/review?fid=');
    expect(text).not.toContain('utm_source=chatgpt.com');
    expect(text).toContain('подарим вам бесплатную доставку');
  });

  it('names what the person ordered', () => {
    expect(buildReviewRequestText('TSHIRT')).toContain('Как вам футболка');
    expect(buildReviewRequestText('CANVAS')).toContain('Как вам холст');
    expect(buildReviewRequestText()).toContain('Как вам фотографии');
  });
});

describe('review reminder eligibility', () => {
  const now = new Date('2026-07-09T00:00:00.000Z');
  const oldSentAt = new Date(now.getTime() - 85 * 60 * 60 * 1000);

  /*
   * Декабрь 2026: десять человек получили «как вам футболка?» раньше самой
   * футболки. «Отправлен» у футболки и холста — передан в производство, а
   * правило читало его как «отдан клиенту».
   */
  it.each(['TSHIRT', 'CANVAS'] as const)(
    '%s в производстве — не просим, сколько бы дней ни прошло',
    (productCategory) => {
      for (const deliveryMethod of [
        'PICKUP',
        'OZON_PVZ',
        'YANDEX_PVZ',
        'PRODUCTION_MSK',
      ] as const) {
        const order = {
          productCategory,
          status: 'SENT',
          deliveryMethod,
          clientReviewLeft: false,
          reviewReminderNotifiedAt: null,
          sentAt: new Date(now.getTime() - 20 * 24 * 60 * 60 * 1000),
          closedAt: null,
        } as const;
        expect(clientReceivedAt(order)).toBeNull();
        expect(isReviewReminderEligible(order, now)).toBe(false);
        expect(isReceiptCheckDue(order, now)).toBe(false);
      }
    },
  );

  it('футболка и холст самовывозом — через сутки после выдачи («Оплачен»)', () => {
    for (const productCategory of ['TSHIRT', 'CANVAS'] as const) {
      const order = {
        productCategory,
        status: 'PAID',
        deliveryMethod: 'PICKUP',
        clientReviewLeft: false,
        reviewReminderNotifiedAt: null,
        // Отправлена в производство давно, а выдана только что.
        sentAt: oldSentAt,
      } as const;
      const hour = 60 * 60 * 1000;
      expect(
        isReviewReminderEligible(
          { ...order, closedAt: new Date(now.getTime() - 23 * hour) },
          now,
        ),
      ).toBe(false);
      expect(
        isReviewReminderEligible(
          { ...order, closedAt: new Date(now.getTime() - 25 * hour) },
          now,
        ),
      ).toBe(true);
    }
  });

  it('доставка без отслеживания: клиенту не пишем, владельца спросим через неделю', () => {
    const day = 24 * 60 * 60 * 1000;
    const order = {
      productCategory: 'PHOTO',
      status: 'SENT',
      deliveryMethod: 'YANDEX_PVZ',
      clientReviewLeft: false,
      reviewReminderNotifiedAt: null,
    } as const;
    const week = { ...order, sentAt: new Date(now.getTime() - 8 * day) };
    expect(isReviewReminderEligible(week, now)).toBe(false);
    expect(isReceiptCheckDue(week, now)).toBe(true);
    expect(
      isReceiptCheckDue(
        { ...order, sentAt: new Date(now.getTime() - 6 * day) },
        now,
      ),
    ).toBe(false);
  });

  it('ночью клиентам не пишем: с 22 до 9 по Москве', () => {
    expect(isClientQuietTime(new Date('2026-12-23T18:59:00Z'))).toBe(false);
    expect(isClientQuietTime(new Date('2026-12-23T19:00:00Z'))).toBe(true);
    expect(isClientQuietTime(new Date('2026-12-23T23:00:00Z'))).toBe(true);
    expect(isClientQuietTime(new Date('2026-12-24T05:59:00Z'))).toBe(true);
    expect(isClientQuietTime(new Date('2026-12-24T06:00:00Z'))).toBe(false);
  });

  it('reminds pickup orders already after 24 hours', () => {
    expect(
      isReviewReminderEligible(
        {
          productCategory: 'PHOTO',
          status: 'PAID',
          deliveryMethod: 'PICKUP',
          clientReviewLeft: false,
          reviewReminderNotifiedAt: null,
          sentAt: new Date(now.getTime() - 25 * 60 * 60 * 1000),
        },
        now,
      ),
    ).toBe(true);

    // до суток — ещё рано
    expect(
      isReviewReminderEligible(
        {
          productCategory: 'PHOTO',
          status: 'PAID',
          deliveryMethod: 'PICKUP',
          clientReviewLeft: false,
          reviewReminderNotifiedAt: null,
          sentAt: new Date(now.getTime() - 23 * 60 * 60 * 1000),
        },
        now,
      ),
    ).toBe(false);
  });

  it('заказ с площадки ждёт выкупа, а не срока', () => {
    /*
     * Раньше здесь стоял таймер: пять дней от «Отгружен». Заказ CRM
     * закрывается, как только площадка взяла посылку, а везут её и лежит
     * она в пункте выдачи сколько придётся — просьба уходила человеку,
     * который товара ещё не видел.
     */
    const marketplace = {
      productCategory: 'TSHIRT',
      status: 'COMPLETED',
      deliveryMethod: 'YANDEX_PVZ',
      clientReviewLeft: false,
      reviewReminderNotifiedAt: null,
      sentAt: oldSentAt,
      isMarketplacePrint: true,
    } as const;

    // Отгружен месяц назад, но площадка не сказала «Доставлен» — молчим.
    expect(
      isReviewReminderEligible(
        { ...marketplace, marketplaceDeliveredAt: null },
        now,
      ),
    ).toBe(false);

    // Забрал — ждём полчаса, чтобы человек успел посмотреть на вещь.
    const minutesAgo = (n: number) => new Date(now.getTime() - n * 60_000);
    expect(
      isReviewReminderEligible(
        { ...marketplace, marketplaceDeliveredAt: minutesAgo(29) },
        now,
      ),
    ).toBe(false);
    expect(
      isReviewReminderEligible(
        { ...marketplace, marketplaceDeliveredAt: minutesAgo(30) },
        now,
      ),
    ).toBe(true);
  });

  it('выкуп работает не только у футболок', () => {
    /*
     * Правило было написано под футболки: только их и печатали для Ozon.
     * Фотокниги и холсты с площадки попадали под общее правило и получали
     * просьбу через 3,5 дня после передачи в печать.
     */
    for (const productCategory of ['PHOTO', 'CANVAS'] as const) {
      expect(
        isReviewReminderEligible(
          {
            productCategory,
            status: 'COMPLETED',
            deliveryMethod: 'YANDEX_PVZ',
            clientReviewLeft: false,
            reviewReminderNotifiedAt: null,
            sentAt: oldSentAt,
            isMarketplacePrint: true,
            marketplaceDeliveredAt: oldSentAt,
          },
          now,
        ),
      ).toBe(true);
    }
  });

  it('выкуп не отменяет остальных запретов', () => {
    // Отзыв уже оставлен или просьба уже уходила — второй раз не пишем.
    const delivered = {
      productCategory: 'TSHIRT',
      status: 'COMPLETED',
      deliveryMethod: 'YANDEX_PVZ',
      sentAt: oldSentAt,
      isMarketplacePrint: true,
      marketplaceDeliveredAt: oldSentAt,
    } as const;

    expect(
      isReviewReminderEligible(
        {
          ...delivered,
          clientReviewLeft: true,
          reviewReminderNotifiedAt: null,
        },
        now,
      ),
    ).toBe(false);
    expect(
      isReviewReminderEligible(
        {
          ...delivered,
          clientReviewLeft: false,
          reviewReminderNotifiedAt: now,
        },
        now,
      ),
    ).toBe(false);
  });

  it('does not remind after a previous notification or without sentAt', () => {
    expect(
      isReviewReminderEligible(
        {
          productCategory: 'PHOTO',
          status: 'SENT',
          deliveryMethod: 'PICKUP',
          clientReviewLeft: false,
          reviewReminderNotifiedAt: now,
          sentAt: oldSentAt,
        },
        now,
      ),
    ).toBe(false);

    // заказ, переведённый в PAID мимо SENT до фикса — sentAt нет
    expect(
      isReviewReminderEligible(
        {
          productCategory: 'PHOTO',
          status: 'PAID',
          deliveryMethod: 'PICKUP',
          clientReviewLeft: false,
          reviewReminderNotifiedAt: null,
          sentAt: null,
        },
        now,
      ),
    ).toBe(false);
  });
});
