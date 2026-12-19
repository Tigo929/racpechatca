import type { OrderPhoto } from '../types/index';
import { orderCanvasMoney } from './canvas-money';

const PRICES = { production: 700, yandexPvz: 99, ozonPvz: 99 };

/** Заказ 20261218-182 со снимка владельца: 2 холста, дизайн, доставка. */
const order = (patch: Partial<OrderPhoto> = {}) =>
  ({
    productCategory: 'CANVAS',
    deliveryMethod: 'PRODUCTION_MSK',
    deliveryCost: 700,
    designDevelopmentCost: 500,
    canvasItems: [
      { pricePosition: 2840, contractorCostPosition: 1744, profitPosition: 1096 },
    ],
    items: [],
    ...patch,
  }) as unknown as OrderPhoto;

it('дизайн входит и в сумму клиента, и в прибыль', () => {
  const money = orderCanvasMoney(order(), PRICES);
  expect(money.clientTotal).toBe(4040);
  expect(money.paidTotal).toBe(2444);
  expect(money.profit).toBe(1596);
  expect(money.profitParts).toEqual([
    { label: 'холсты', value: 1096 },
    { label: 'дизайн', value: 500 },
  ]);
});

it('срочность, свободные позиции, доставка и скидка — тоже в расчёте', () => {
  const money = orderCanvasMoney(
    order({
      urgencyFee: 300,
      discountAmount: 200,
      deliveryCost: 800,
      items: [{ pricePosition: 150 }] as never,
    }),
    PRICES,
  );
  // 2840 + 500 + 300 + 150 + 800 − 200
  expect(money.clientTotal).toBe(4390);
  expect(money.profit).toBe(4390 - 2444);
  expect(money.profitParts.reduce((s, p) => s + p.value, 0)).toBe(money.profit);
});

it('Яндекс ПВЗ: платим перевозчику, остальное наше; самовывоз бесплатный', () => {
  const pvz = orderCanvasMoney(
    order({ deliveryMethod: 'YANDEX_PVZ', deliveryCost: 400 }),
    PRICES,
  );
  expect(pvz.paidTotal).toBe(1744 + 99);
  expect(pvz.byContractor).toBe(false);
  const pickup = orderCanvasMoney(
    order({ deliveryMethod: 'PICKUP', deliveryCost: 0 }),
    PRICES,
  );
  expect(pickup.paidTotal).toBe(1744);
});
