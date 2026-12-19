/**
 * Деньги по заказу: клиент платит → отдаю → остаётся мне.
 *
 * Для карточки считает сервер (crm-new/src/order-photo/order-money.ts) по
 * формуле отчёта о прибыли. Здесь только вид ответа и расчёт для формы
 * новой заявки по холстам: заказа на сервере ещё нет.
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

export interface CanvasDraft {
  canvases: number;
  canvasesCost: number;
  extra: number;
  design: number;
  urgency: number;
  discount: number;
  deliveryCharged: number;
  deliveryPaid: number;
  /** Доставку везёт подрядчик (по Москве), а не перевозчик. */
  byContractor: boolean;
}

const notZero = (line: MoneyLine) => line.value !== 0;
const total = (lines: MoneyLine[]) => lines.reduce((s, l) => s + l.value, 0);

/** Расчёт для ещё не созданной заявки на холст. */
export function canvasDraftMoney(d: CanvasDraft): OrderMoney {
  const income = [
    { label: 'Холсты', value: d.canvases },
    { label: 'Свободные позиции', value: d.extra },
    { label: 'Разработка дизайна', value: d.design },
    { label: 'Срочность', value: d.urgency },
    { label: 'Доставка', value: d.deliveryCharged },
    { label: 'Скидка клиенту', value: -d.discount },
  ].filter(notZero);
  const costs = [
    { label: 'Подрядчику за холсты', value: d.canvasesCost },
    {
      label: d.byContractor ? 'Подрядчику за доставку' : 'Перевозчику за доставку',
      value: d.deliveryPaid,
    },
  ].filter(notZero);
  return {
    clientTotal: total(income),
    income,
    paidTotal: total(costs),
    costs,
    profit: total(income) - total(costs),
    parts: [
      { label: 'холсты', value: d.canvases - d.canvasesCost },
      { label: 'свободные позиции', value: d.extra },
      { label: 'дизайн', value: d.design },
      { label: 'срочность', value: d.urgency },
      { label: 'доставка', value: d.deliveryCharged - d.deliveryPaid },
      { label: 'скидка', value: -d.discount },
    ].filter(notZero),
    notes: [],
  };
}
