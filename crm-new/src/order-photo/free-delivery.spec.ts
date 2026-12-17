import {
  FREE_DELIVERY_FROM,
  freeDeliveryFrom,
  leadDeliveryCost,
} from './free-delivery';

/**
 * Доставка в заявке с сайта.
 *
 * Сумму клиент видит на сайте до отправки. Если CRM посчитает иначе, в
 * подтверждении окажется другое число — а названную и потом изменённую
 * сумму человек запоминает надолго.
 */
describe('стоимость доставки в заявке', () => {
  const price = 300;
  const productCategory = 'PHOTO';

  it('самовывоз бесплатен всегда', () => {
    expect(
      leadDeliveryCost({
        yandexPvz: false,
        positionsTotal: 100,
        price,
        productCategory,
      }),
    ).toBe(0);
    expect(
      leadDeliveryCost({
        yandexPvz: false,
        positionsTotal: 5000,
        price,
        productCategory,
      }),
    ).toBe(0);
  });

  it('ниже порога доставка платная', () => {
    expect(
      leadDeliveryCost({
        yandexPvz: true,
        positionsTotal: 700,
        price,
        productCategory,
      }),
    ).toBe(300);
  });

  it('на пороге доставка уже бесплатна', () => {
    // Ровно 1200 — это «заказ от 1200», а не «больше 1200».
    expect(
      leadDeliveryCost({
        yandexPvz: true,
        positionsTotal: FREE_DELIVERY_FROM,
        price,
        productCategory,
      }),
    ).toBe(0);
  });

  it('выше порога бесплатна', () => {
    expect(
      leadDeliveryCost({
        yandexPvz: true,
        positionsTotal: 5000,
        price,
        productCategory,
      }),
    ).toBe(0);
  });

  it('порог считается по позициям, а не по итогу с доставкой', () => {
    /*
     * Иначе доплата проталкивала бы сама себя: 950 + 300 = 1250 ≥ 1200,
     * и доставка обнулялась бы, снова опуская сумму под порог.
     */
    expect(
      leadDeliveryCost({
        yandexPvz: true,
        positionsTotal: 950,
        price,
        productCategory,
      }),
    ).toBe(300);
  });

  it('порог по умолчанию совпадает с тем, что показывает сайт', () => {
    // Числа живут в двух местах и меняются только вместе.
    expect(FREE_DELIVERY_FROM).toBe(1200);
  });

  /*
   * 17.12.2026, заказ 20261217-162: сайт показал 1 200 + 300 ₽, а CRM
   * написала клиенту «Доставка Ozon ПВЗ — бесплатно». Владелец: у футболки
   * доставка в ПВЗ 300 ₽ в любом случае.
   */
  it('футболка: доставка в ПВЗ платная при любой сумме', () => {
    expect(freeDeliveryFrom('TSHIRT')).toBe(0);
    for (const positionsTotal of [0, 1199, 1200, 2400, 50_000]) {
      expect(
        leadDeliveryCost({
          yandexPvz: true,
          positionsTotal,
          price,
          productCategory: 'TSHIRT',
        }),
      ).toBe(300);
    }
  });

  it('футболка: самовывоз остаётся бесплатным', () => {
    expect(
      leadDeliveryCost({
        yandexPvz: false,
        positionsTotal: 1200,
        price,
        productCategory: 'TSHIRT',
      }),
    ).toBe(0);
  });
});
