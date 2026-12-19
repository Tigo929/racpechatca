/**
 * Предоплата и остаток — общий расчёт для всех категорий (фото/футболки/холсты).
 *
 * Клиент вносит предоплату один раз конкретной суммой. Дальше заказ может
 * меняться (добавили позицию, сняли доставку), но внесённая сумма не меняется —
 * меняется только остаток. Поэтому остаток считается как «сумма − предоплата»,
 * а не как 50% от текущей суммы. Копия логики бэкенда (crm-new/.../prepayment.ts),
 * чтобы сообщения клиенту и стикер/задание партнёру совпадали до рубля.
 */

/** Доля предоплаты по умолчанию, пока клиент не внёс конкретную сумму. */
export const DEFAULT_PREPAY_RATE = 0.5;

/** Половина суммы, округление вверх. */
export function halfOf(total: number): number {
  return Math.ceil(Math.max(0, Math.round(total)) * DEFAULT_PREPAY_RATE);
}

export interface Prepayment {
  /** Сколько внести/внесено предоплатой. */
  prepaid: number;
  /** Сколько останется доплатить. Отрицательное — переплата, к возврату. */
  balanceDue: number;
  /** Предоплата зафиксирована реальной суммой (true) или это ориентир 50% (false). */
  recorded: boolean;
}

export function computePrepayment(
  total: number,
  prepaidAmount: number | null | undefined,
  /** Предоплата из счёта клиенту: без записи считаем от неё, допы её не меняют. */
  asked?: number | null,
): Prepayment {
  const safeTotal = Math.max(0, Math.round(total));
  if (prepaidAmount === null || prepaidAmount === undefined) {
    // Заказ уменьшили до суммы счёта и ниже — снова половина: деньги не проверены.
    const prepaid = asked && asked < safeTotal ? asked : halfOf(safeTotal);
    return { prepaid, balanceDue: safeTotal - prepaid, recorded: false };
  }
  const prepaid = Math.max(0, Math.round(prepaidAmount));
  return { prepaid, balanceDue: safeTotal - prepaid, recorded: true };
}

/**
 * Показать менеджеру, что фактическая предоплата не записана.
 *
 * Сообщение клиенту при этом остаётся правильным — в нём стоит ориентир
 * 50%, обещанный при оформлении. Но проверить поступление перед выдачей
 * нужно, и место этой проверки — карточка заказа, а не текст покупателю.
 */
export function prepaymentNeedsAttention(order: {
  status?: string;
  prepaidAmount?: number | null;
}): boolean {
  if (order.status === 'PAID' || order.status === 'COMPLETED') return false;
  return order.prepaidAmount === null || order.prepaidAmount === undefined;
}

/** Amount actually due; a suggested 50% deposit is not a received payment. */
export function actualBalanceDue(total: number, prepaidAmount: number | null | undefined, status?: string): number {
  if (status === 'PAID' || status === 'COMPLETED') return 0;
  return Math.max(0, Math.round(total)) - Math.max(0, Math.round(prepaidAmount ?? 0));
}
