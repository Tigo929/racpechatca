/**
 * Пачка «Создать отгрузки»: какие заказы можно отметить и что у них с оплатой.
 *
 * Сами отправления создаёт тот же запрос, что и кнопка «Создать отправление»
 * в карточке, поэтому последнее слово за сервером (shipmentBlocker в
 * crm-new/src/ozon-delivery/ozon-shipment.ts). Здесь — только то, что видно
 * заранее, чтобы не узнавать про неоплаченный заказ из отказа.
 */
import { actualBalanceDue, computePrepayment } from './prepayment';

export interface BulkShipmentCandidate {
  productCategory: string;
  status: string;
  deliveryMethod: string;
  executorId?: string | null;
}

/** Почему галочку поставить нельзя; null — можно. */
export function bulkShipmentBlocker(order: BulkShipmentCandidate): string | null {
  if (order.productCategory !== 'PHOTO') return 'Пачкой отгружаются только заказы фотопечати.';
  if (order.status !== 'READY') return 'Отгрузку создают, когда заказ готов.';
  if (order.deliveryMethod !== 'OZON_PVZ') return 'Отправление создаётся только для доставки «Ozon ПВЗ».';
  // Без исполнителя заказ не перейдёт в «Отгрузка создана», а посылка в Ozon
  // уже появится — поэтому сначала назначают.
  if (!order.executorId) return 'Не назначен исполнитель.';
  return null;
}

export interface PayableOrder {
  status?: string;
  totalOrder?: number | null;
  prepaidAmount?: number | null;
  prepayAsked?: number | null;
  clientPaidAt?: string | null;
}

export interface PaymentState {
  /**
   * paid — внесено всё; rest — внесена часть, ждём остаток;
   * unmarked — об оплате в заказе ничего не отмечено.
   */
  kind: 'paid' | 'rest' | 'unmarked';
  /** Сколько не хватает по записям в CRM. */
  due: number;
  /** Что назвали клиенту в счёте — только для подсказки, это не деньги. */
  asked: number;
}

export function paymentState(order: PayableOrder): PaymentState {
  const total = order.totalOrder ?? 0;
  const due = order.clientPaidAt
    ? 0
    : Math.max(0, actualBalanceDue(total, order.prepaidAmount, order.status));
  if (due === 0) return { kind: 'paid', due, asked: 0 };
  const unmarked = order.prepaidAmount === null || order.prepaidAmount === undefined;
  return {
    kind: unmarked ? 'unmarked' : 'rest',
    due,
    asked: computePrepayment(total, order.prepaidAmount, order.prepayAsked).prepaid,
  };
}

/** Чего не хватает в заказе, чтобы Ozon принял посылку; null — всё есть. */
export function deliveryGap(order: {
  pickupPointId?: string | null;
  recipientName?: string | null;
  recipientPhone?: string | null;
}): string | null {
  const missing = [
    !order.pickupPointId && 'пункт выдачи',
    !order.recipientName?.trim() && 'имя получателя',
    !order.recipientPhone?.trim() && 'телефон получателя',
  ].filter(Boolean);
  return missing.length ? `Не заполнено: ${missing.join(', ')}` : null;
}
