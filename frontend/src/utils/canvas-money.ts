import type { EnumDeliveryMethod, OrderPhoto } from '../types/index';

/**
 * Деньги по заказу холста: что платит клиент, что отдаём и что остаётся.
 *
 * Одна функция на карточку и на форму заявки. Раньше вверху карточки стояла
 * «Маржа» только по холстам, внизу «Моя прибыль» с дизайном, а срочность и
 * свободные позиции терялись — три разных ответа на один вопрос. Считаем как
 * отчёт о прибыли: всё, что заплатил клиент, минус подрядчик и доставка.
 */
export interface CanvasMoneyInput {
  /** Холсты клиенту, вместе с лаком и багетом. */
  canvases: number;
  /** Холсты у подрядчика, вместе с лаком и багетом. */
  canvasesCost: number;
  /** Свободные позиции: упаковка, подвес — себестоимости у них нет. */
  extra: number;
  design: number;
  urgency: number;
  discount: number;
  deliveryCharged: number;
  deliveryPaid: number;
  /** Доставку везёт подрядчик (по Москве), а не перевозчик. */
  byContractor: boolean;
}

export interface CanvasMoney extends CanvasMoneyInput {
  clientTotal: number;
  paidTotal: number;
  profit: number;
  /** Из чего сложилась прибыль. Сумма строк всегда равна profit. */
  profitParts: { label: string; value: number }[];
}

export function canvasMoney(input: CanvasMoneyInput): CanvasMoney {
  const clientTotal =
    input.canvases +
    input.extra +
    input.design +
    input.urgency +
    input.deliveryCharged -
    input.discount;
  const paidTotal = input.canvasesCost + input.deliveryPaid;
  const profitParts = [
    { label: 'холсты', value: input.canvases - input.canvasesCost },
    { label: 'дизайн', value: input.design },
    { label: 'срочность', value: input.urgency },
    { label: 'свободные позиции', value: input.extra },
    { label: 'доставка', value: input.deliveryCharged - input.deliveryPaid },
    { label: 'скидка', value: -input.discount },
  ].filter((part) => part.value !== 0);
  return {
    ...input,
    clientTotal,
    paidTotal,
    profit: clientTotal - paidTotal,
    profitParts,
  };
}

export interface CanvasDeliveryPrices {
  production: number;
  yandexPvz: number;
  ozonPvz: number;
}

/** Сколько доставка стоит нам самим. Самовывоз — ничего. */
export function canvasDeliveryPaid(
  method: EnumDeliveryMethod | undefined,
  prices: CanvasDeliveryPrices,
): number {
  if (method === 'PRODUCTION_MSK') return prices.production;
  if (method === 'YANDEX_PVZ') return prices.yandexPvz;
  if (method === 'OZON_PVZ') return prices.ozonPvz;
  return 0;
}

const sum = <T>(rows: T[] | undefined, pick: (row: T) => number | undefined) =>
  (rows ?? []).reduce((acc, row) => acc + (pick(row) ?? 0), 0);

export function orderCanvasMoney(
  order: OrderPhoto,
  prices: CanvasDeliveryPrices,
): CanvasMoney {
  return canvasMoney({
    canvases: sum(order.canvasItems, (i) => i.pricePosition),
    canvasesCost: sum(order.canvasItems, (i) => i.contractorCostPosition),
    extra: sum(order.items, (i) => i.pricePosition),
    design: order.designDevelopmentCost ?? 0,
    urgency: order.urgencyFee ?? 0,
    discount: order.discountAmount ?? 0,
    deliveryCharged: order.deliveryCost ?? 0,
    deliveryPaid: canvasDeliveryPaid(order.deliveryMethod, prices),
    byContractor: order.deliveryMethod === 'PRODUCTION_MSK',
  });
}
