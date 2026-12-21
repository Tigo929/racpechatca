import {
  orderCostOfGoods,
  type CostSettings,
  type OrderCogsSource,
} from 'src/reports/order-cogs';
import {
  deliveryPaidFor,
  ozonShipmentCost,
} from 'src/reports/order-delivery-cost';
import { settleOrder } from 'src/partner/partner-settlement';
import { settlementPositions } from 'src/partner/settlement-positions';
import { printsPerSheet } from './photo-material';

/**
 * Деньги по одному заказу: клиент платит → отдаю → остаётся мне.
 *
 * До 19.12.2026 карточка считала это в браузере, тремя разными способами:
 * холсты теряли срочность, фото — срочность и часть доставки, у футболок
 * печать на вещи клиента целиком шла в прибыль, хотя партнёр получает с неё
 * долю. Теперь считает сервер теми же функциями, что отчёт о прибыли, и
 * расходиться карточке с отчётом не с чего (order-money.spec.ts сверяет их).
 */

export interface MoneyLine {
  label: string;
  value: number;
}

export interface OrderMoney {
  clientTotal: number;
  income: MoneyLine[];
  paidTotal: number;
  costs: MoneyLine[];
  profit: number;
  /** Из чего сложилась прибыль. Сумма строк всегда равна profit. */
  parts: MoneyLine[];
  notes: string[];
}

export interface OrderMoneySource extends OrderCogsSource {
  status: string;
  deliveryMethod: string;
  deliveryMkadKm?: number | null;
  deliveryCost: number;
  designDevelopmentCost: number;
  urgencyFee: number;
  discountAmount: number;
  canvasItems: { pricePosition: number; contractorCostPosition: number }[];
  ozonShipment?: Parameters<typeof ozonShipmentCost>[0];
  /** Начисления, кроме отменённых. */
  accruals: { salaryAmount: number }[];
  executor?: { role: string; rateBasisPoints: number | null } | null;
}

const GOODS: Record<string, { income: string; part: string; extra: string }> = {
  PHOTO: { income: 'Фото', part: 'фото', extra: '' },
  TSHIRT: { income: 'Футболки', part: 'футболки', extra: 'Доп. позиции' },
  CANVAS: { income: 'Холсты', part: 'холсты', extra: 'Свободные позиции' },
};

/** Зарплату за заказ начисляют при отправке — дальше прогнозировать нечего. */
const SALARY_SETTLED = ['SENT', 'PAID', 'COMPLETED', 'DONE', 'CANCELLED'];

const sum = <T>(rows: T[], pick: (row: T) => number) =>
  rows.reduce((acc, row) => acc + pick(row), 0);

const rub = (value: number) => `${value.toLocaleString('ru-RU')} ₽`;

const percent = (basisPoints: number) =>
  `${(basisPoints / 100).toLocaleString('ru-RU')} %`;

const sheetsWord = (n: number) =>
  n % 10 === 1 && n % 100 !== 11
    ? 'лист'
    : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100)
      ? 'листа'
      : 'листов';

export function orderMoney(
  order: OrderMoneySource,
  s: CostSettings,
): OrderMoney {
  const names = GOODS[order.productCategory] ?? GOODS.PHOTO;
  const isPhoto = order.productCategory === 'PHOTO';
  const notes: string[] = [];

  const itemsTotal = sum(order.items, (i) => i.pricePosition);
  const goods = isPhoto
    ? itemsTotal
    : sum(order.tshirtItems, (i) => i.pricePosition) +
      sum(order.canvasItems, (i) => i.pricePosition);
  const extra = isPhoto ? 0 : itemsTotal;

  const income: MoneyLine[] = [
    { label: names.income, value: goods },
    { label: names.extra, value: extra },
    { label: 'Разработка дизайна', value: order.designDevelopmentCost },
    { label: 'Срочность', value: order.urgencyFee },
    { label: 'Доставка', value: order.deliveryCost },
    { label: 'Скидка клиенту', value: -order.discountAmount },
  ].filter((line) => line.value !== 0);
  const clientTotal = sum(income, (line) => line.value);

  const costs: MoneyLine[] = [];
  const cogs = orderCostOfGoods(order, s);
  // Сколько из выплаты партнёру приходится на доп. позиции, а не на футболки.
  let extraCost = 0;

  if (isPhoto) {
    const sheets = sum(order.items, (i) =>
      Math.ceil(Math.max(0, i.quantity) / printsPerSheet(i.formatPaper)),
    );
    costs.push({
      label: `Бумага, ${sheets} ${sheetsWord(sheets)}`,
      value: cogs.rub,
    });
  } else if (order.productCategory === 'CANVAS') {
    costs.push({ label: 'Подрядчику за холсты', value: cogs.rub });
    if (!cogs.reliable) {
      notes.push('Цена подрядчика не указана: прибыль показана без неё.');
    }
  } else if (order.productCategory === 'TSHIRT') {
    const positions = settlementPositions(order);
    const settled = settleOrder(positions, s.partnerRateBasisPoints);
    const sameRate = positions.every(
      (p) =>
        p.rateBasisPoints == null ||
        p.rateBasisPoints === s.partnerRateBasisPoints,
    );
    extraCost =
      cogs.rub -
      settleOrder(
        settlementPositions({ tshirtItems: order.tshirtItems }),
        s.partnerRateBasisPoints,
      ).reward;
    costs.push(
      { label: 'Партнёру за материалы', value: settled.materials },
      {
        label: sameRate
          ? `Партнёру его доля, ${percent(s.partnerRateBasisPoints)}`
          : 'Партнёру его доля',
        value: settled.partnerProfit,
      },
    );
    if (settled.reward > 0) {
      notes.push(
        `Партнёру всего ${rub(settled.reward)}. Этот расход CRM записывает сама, когда заказ станет «Оплачен».`,
      );
    }
  }

  const salary = salaryCost(order, clientTotal, isPhoto, notes);
  if (salary) costs.push(salary);

  const deliveryPaid =
    ozonShipmentCost(order.ozonShipment) ??
    deliveryPaidFor(order.deliveryMethod, s, order.deliveryMkadKm);
  costs.push({
    label:
      order.deliveryMethod === 'PRODUCTION_MSK'
        ? 'Подрядчику за доставку'
        : 'Перевозчику за доставку',
    value: deliveryPaid,
  });

  const shown = costs.filter((line) => line.value !== 0);
  const paidTotal = sum(shown, (line) => line.value);

  return {
    clientTotal,
    income,
    paidTotal,
    costs: shown,
    profit: clientTotal - paidTotal,
    parts: [
      {
        label: names.part,
        value: goods - (cogs.rub - extraCost) - (salary?.value ?? 0),
      },
      { label: names.extra.toLowerCase(), value: extra - extraCost },
      { label: 'дизайн', value: order.designDevelopmentCost },
      { label: 'срочность', value: order.urgencyFee },
      { label: 'доставка', value: order.deliveryCost - deliveryPaid },
      { label: 'скидка', value: -order.discountAmount },
    ].filter((line) => line.value !== 0),
    notes,
  };
}

/**
 * Зарплата: начисленная, а до отправки — сколько начислится.
 *
 * Без прогноза заказ в работе показывал бы прибыль больше настоящей, и в
 * день отправки она «падала» бы на треть.
 */
function salaryCost(
  order: OrderMoneySource,
  clientTotal: number,
  isPhoto: boolean,
  notes: string[],
): MoneyLine | null {
  if (order.accruals.length > 0) {
    return {
      label: 'Зарплата исполнителя',
      value: sum(order.accruals, (a) => a.salaryAmount),
    };
  }
  if (!isPhoto || SALARY_SETTLED.includes(order.status)) return null;
  if (!order.executor) {
    notes.push(
      'Исполнитель не назначен: его зарплата из прибыли ещё не вычтена.',
    );
    return null;
  }
  const rate = order.executor.rateBasisPoints;
  if (order.executor.role !== 'EXECUTOR' || !rate) return null;
  // База та же, что при начислении: чек без доставки и срочности.
  const base = Math.max(0, clientTotal - order.deliveryCost - order.urgencyFee);
  return {
    label: `Зарплата исполнителя, ${percent(rate)} (начислится при отправке)`,
    value: Math.round((base * rate) / 10_000),
  };
}
