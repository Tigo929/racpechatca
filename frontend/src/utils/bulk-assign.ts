/**
 * Каким фотозаказам можно назначить исполнителя пачкой.
 *
 * Тот же отбор, что на сервере (crm-new/src/order-photo/bulk-assign.ts),
 * и ответы обязаны совпадать.
 */

export interface BulkAssignCandidate {
  productCategory: string;
  status: string;
  executorId?: string | null;
}

/**
 * Обращение ещё не заказ, а отправленные и закрытые заказы трогать пачкой
 * нельзя: назначение у «Отправлен» сразу начисляет зарплату. Такие правят
 * по одному в карточке.
 */
const NOT_ASSIGNABLE = new Set([
  'LEAD',
  'SENT',
  'DONE',
  'PAID',
  'READY_FOR_REVIEW',
  'COMPLETED',
  'CANCELLED',
]);

/** Почему заказ нельзя назначить пачкой; null — можно. */
export function bulkAssignBlocker(order: BulkAssignCandidate): string | null {
  if (order.productCategory !== 'PHOTO') {
    return 'Исполнитель назначается только заказам фотопечати.';
  }
  if (order.executorId) {
    return 'Исполнитель уже назначен — сменить его можно в карточке заказа.';
  }
  if (NOT_ASSIGNABLE.has(order.status)) {
    return 'Заказ уже отправлен или закрыт — назначьте в карточке заказа.';
  }
  return null;
}
