import type { EnumStatus } from '../types/index';

/**
 * Путь холста — четыре этапа (решение владельца, 19.12.2026):
 *
 *   На согласовании → У подрядчика → Готов → Оплачен
 *
 * «Обратился», «Новый» и «На согласовании» для него одно и то же — собираем
 * с клиента данные; «В работе» подрядчик никогда не сообщал. Статусы в базе
 * прежние, объединяется только то, что видит человек. Копия правила для
 * отбора в списке — crm-new/src/order-photo/canvas-flow.ts.
 */
const CANVAS_STAGE: Partial<Record<EnumStatus, EnumStatus>> = {
  LEAD: 'NEW',
  APPROVAL_SENT: 'NEW',
  FOLDER_STRUCTURE_CREATED: 'NEW',
  PRINTED: 'NEW',
  IN_PROGRESS: 'SENT',
  DONE: 'READY',
  READY_FOR_REVIEW: 'READY',
};

export function canvasFlowStatus(status: EnumStatus): EnumStatus {
  return CANVAS_STAGE[status] ?? status;
}

/** Статус, которым красим и подписываем заказ: у холста — его этап. */
export function shownStatus(order: {
  status: EnumStatus;
  productCategory?: string | null;
}): EnumStatus {
  return order.productCategory === 'CANVAS' ? canvasFlowStatus(order.status) : order.status;
}

const CLOSED: string[] = ['PAID', 'SENT', 'DONE', 'COMPLETED', 'CANCELLED'];

/**
 * Заказ отдан или закрыт: срок и срочность больше не показываем.
 * У холста SENT — «У подрядчика»: работа идёт, и срок как раз важен.
 */
export function isHandedOff(order: {
  status: string;
  productCategory?: string | null;
}): boolean {
  if (order.productCategory === 'CANVAS' && order.status === 'SENT') return false;
  return CLOSED.includes(order.status);
}
