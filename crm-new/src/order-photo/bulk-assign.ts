/**
 * Назначить исполнителя сразу нескольким фотозаказам (просьба владельца
 * 16.12.2026): новые заказы раздают разом, а открывать приходилось каждый.
 *
 * Пачка берёт только заказы без исполнителя. Переназначить чужую работу
 * случайной галочкой нельзя — для этого есть карточка заказа.
 *
 * Тот же отбор повторён на фронте (frontend/src/utils/bulk-assign.ts).
 */

export const BULK_ASSIGN_LIMIT = 100;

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

export interface BulkAssignResult {
  results: {
    id: string;
    numberOrder: string | null;
    ok: boolean;
    error?: string;
  }[];
  assigned: number;
  failed: number;
}
