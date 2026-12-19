import { addOrder, emptyBucket } from 'src/reports/reports.service';
import { costSettingsFrom } from 'src/reports/order-cogs';
import { orderMoney, type OrderMoneySource } from './order-money';

const S = costSettingsFrom(null); // партнёру 30 %, Яндекс 99 ₽, Ozon 140 ₽

const base: OrderMoneySource = {
  productCategory: 'PHOTO',
  status: 'NEW',
  deliveryMethod: 'PICKUP',
  deliveryCost: 0,
  designDevelopmentCost: 0,
  urgencyFee: 0,
  discountAmount: 0,
  items: [],
  tshirtItems: [],
  canvasItems: [],
  accruals: [],
  executor: null,
};

const free = (pricePosition: number, patch = {}) => ({
  formatPaper: '10x15',
  quantity: 1,
  pricePosition,
  printOnClientItem: false,
  thermalCost: 0,
  partnerPayout: null,
  partnerRateBasisPoints: null,
  ...patch,
});

const tshirt = (pricePosition: number) => ({
  pricePosition,
  quantity: 1,
  designCost: 0,
  thermalCost: 70,
  blankCost: 260,
  clientItem: false,
});

const canvas: OrderMoneySource = {
  ...base,
  productCategory: 'CANVAS',
  deliveryMethod: 'PRODUCTION_MSK',
  deliveryCost: 700,
  designDevelopmentCost: 500,
  canvasItems: [{ pricePosition: 2840, contractorCostPosition: 1744 }],
};

const photo: OrderMoneySource = {
  ...base,
  deliveryMethod: 'YANDEX_PVZ',
  deliveryCost: 300,
  urgencyFee: 500,
  discountAmount: 100,
  items: [free(1000, { quantity: 100 })],
  accruals: [{ salaryAmount: 270 }],
  status: 'SENT',
};

const shirts: OrderMoneySource = {
  ...base,
  productCategory: 'TSHIRT',
  deliveryMethod: 'OZON_PVZ',
  deliveryCost: 300,
  designDevelopmentCost: 400,
  tshirtItems: [tshirt(1200)],
  items: [free(600, { printOnClientItem: true, thermalCost: 70 }), free(150)],
};

/** Прибыль того же заказа в отчёте о прибыли. */
function pnlProfit(order: OrderMoneySource, totalOrder: number): number {
  const bucket = emptyBucket();
  addOrder(bucket, { ...order, totalOrder } as never, S);
  return bucket.photoProfit + bucket.tshirtProfit + bucket.canvasProfit;
}

describe('деньги по заказу', () => {
  it.each([
    ['фото', photo],
    ['футболки', shirts],
    ['холсты', canvas],
    [
      'самовывоз без допов',
      {
        ...canvas,
        deliveryMethod: 'PICKUP',
        deliveryCost: 0,
        designDevelopmentCost: 0,
      },
    ],
    [
      'настоящая цена отправки Ozon',
      {
        ...shirts,
        ozonShipment: {
          actualCost: 87,
          estimatedCost: 120,
          estimatedInsurance: 5,
        },
      },
    ],
  ])(
    '%s: прибыль та же, что в отчёте, и складывается из частей',
    (_, order) => {
      const money = orderMoney(order, S);
      expect(money.profit).toBe(pnlProfit(order, money.clientTotal));
      const total = (rows: { value: number }[]) =>
        rows.reduce((acc, row) => acc + row.value, 0);
      expect(total(money.income)).toBe(money.clientTotal);
      expect(total(money.costs)).toBe(money.paidTotal);
      expect(total(money.parts)).toBe(money.profit);
    },
  );

  it('холст 182: дизайн и в сумме клиента, и в прибыли', () => {
    expect(orderMoney(canvas, S)).toEqual({
      clientTotal: 4040,
      income: [
        { label: 'Холсты', value: 2840 },
        { label: 'Разработка дизайна', value: 500 },
        { label: 'Доставка', value: 700 },
      ],
      paidTotal: 2444,
      costs: [
        { label: 'Подрядчику за холсты', value: 1744 },
        { label: 'Подрядчику за доставку', value: 700 },
      ],
      profit: 1596,
      parts: [
        { label: 'холсты', value: 1096 },
        { label: 'дизайн', value: 500 },
      ],
      notes: [],
    });
  });

  it('футболки: за печать на вещи клиента партнёр тоже получает долю', () => {
    const money = orderMoney(shirts, S);
    // Футболка: (1200 − 330) × 30 % = 261; вещь клиента: (600 − 70) × 30 % = 159.
    expect(money.costs).toEqual([
      { label: 'Партнёру за материалы', value: 400 },
      { label: 'Партнёру его доля, 30 %', value: 420 },
      { label: 'Перевозчику за доставку', value: 140 },
    ]);
    expect(money.parts).toEqual([
      { label: 'футболки', value: 1200 - 330 - 261 },
      { label: 'доп. позиции', value: 750 - 70 - 159 },
      { label: 'дизайн', value: 400 },
      { label: 'доставка', value: 160 },
    ]);
    expect(money.notes[0]).toContain('Партнёру всего 820 ₽');
  });

  it('фото до отправки: зарплата вычтена заранее, ровно та, что начислится', () => {
    const money = orderMoney(
      {
        ...photo,
        status: 'IN_PROGRESS',
        accruals: [],
        executor: { role: 'EXECUTOR', rateBasisPoints: 3000 },
      },
      S,
    );
    expect(money.profit).toBe(orderMoney(photo, S).profit);
    expect(money.costs[1]).toEqual({
      label: 'Зарплата исполнителя, 30 % (начислится при отправке)',
      value: 270,
    });
  });

  it('исполнителя ещё нет — говорим, что зарплата не вычтена', () => {
    const money = orderMoney({ ...photo, status: 'NEW', accruals: [] }, S);
    expect(money.notes).toEqual([
      'Исполнитель не назначен: его зарплата из прибыли ещё не вычтена.',
    ]);
  });

  it('холст без цены подрядчика — предупреждаем', () => {
    const money = orderMoney(
      {
        ...canvas,
        canvasItems: [{ pricePosition: 2840, contractorCostPosition: 0 }],
      },
      S,
    );
    expect(money.notes[0]).toContain('Цена подрядчика не указана');
  });
});
