import { marketplaceTshirtStatusError } from './marketplace-tshirt';

/** Client delivery and outsourced production are separate stages. */
export interface FulfillmentOrder {
  status: string;
  deliveryMethod: string;
  productCategory: string;
  /** Футболка с площадки ходит своим путём — см. marketplace-tshirt.ts. */
  isMarketplacePrint?: boolean | null;
}

/** Холст везёт клиенту сам подрядчик. */
export function deliveredByContractor(order: {
  deliveryMethod: string;
}): boolean {
  return order.deliveryMethod === 'PRODUCTION_MSK';
}

/** Отгрузку оформляем, только когда посылку сдаём сами (пункты выдачи). */
export function needsShipmentStatus(order: {
  deliveryMethod: string;
}): boolean {
  return order.deliveryMethod !== 'PICKUP' && !deliveredByContractor(order);
}

export function fulfillmentError(
  order: FulfillmentOrder,
  next: string,
): string | null {
  if (next === order.status) return null;
  if (order.status === 'PAID' || order.status === 'COMPLETED') {
    return 'Заказ закрыт. Изменение рабочего статуса после расчётов недоступно.';
  }
  const marketplaceError = marketplaceTshirtStatusError(order, next);
  if (marketplaceError) return marketplaceError;
  const external =
    order.productCategory === 'CANVAS' || order.productCategory === 'TSHIRT';
  const shipment = needsShipmentStatus(order);
  const ready = ['READY', 'DONE', 'READY_FOR_REVIEW'].includes(order.status);
  const byContractor = deliveredByContractor(order);
  if (next === 'SHIPMENT_CREATED') {
    if (byContractor)
      return 'Холст везёт подрядчик — отгрузку создавать не нужно.';
    if (!shipment)
      return 'Для самовывоза отгрузка не нужна. Используйте статус «Готов к выдаче».';
    if (!ready && !(order.status === 'SENT' && !external))
      return 'Сначала переведите заказ в «Готов», затем создавайте отгрузку.';
  }
  if (next === 'SENT' && !external) {
    if (shipment && order.status !== 'SHIPMENT_CREATED')
      return 'Сначала создайте отгрузку, затем переводите заказ в «Отправлен».';
    if (!shipment && !ready)
      return 'Сначала подготовьте заказ к выдаче, затем отметьте «Выдан клиенту».';
  }
  if (next === 'PAID') {
    if (!external && order.status !== 'SENT')
      return shipment
        ? 'Сначала переведите заказ в «Отправлен», затем завершайте расчёты.'
        : 'Сначала отметьте «Выдан клиенту», затем завершайте расчёты. Предоплату укажите отдельно.';
    // Подрядчик сам везёт холст и берёт остаток с клиента: «Готов» на этом
    // пути не обязателен, закрыть заказ можно сразу после передачи ему.
    const closable = shipment
      ? order.status === 'SHIPMENT_CREATED'
      : ready ||
        (byContractor &&
          ['SENT', 'IN_PROGRESS', 'SHIPMENT_CREATED'].includes(order.status));
    if (external && byContractor && !closable)
      return 'Сначала передайте заказ подрядчику. Предоплату укажите отдельно.';
    if (external && !closable)
      return shipment
        ? 'Сначала создайте клиентскую отгрузку, затем завершайте расчёты.'
        : 'Сначала дождитесь готовности заказа. Предоплату укажите отдельно.';
  }
  return null;
}
