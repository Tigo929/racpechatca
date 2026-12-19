/**
 * Расчёт предоплаты и остатка — один на весь проект.
 *
 * Клиент вносит предоплату один раз конкретной суммой. Потом заказ может
 * меняться: добавили футболку, убрали позицию, сняли доставку. Сумма
 * заказа при этом другая, но ВНЕСЁННАЯ предоплата не меняется — меняется
 * только остаток. Раньше остаток считался как 50% от текущей суммы, и после
 * любой правки он «уезжал»: клиент внёс 1500, добавил вторую футболку —
 * система показывала предоплату уже как 50% от новой суммы, а не 1500.
 *
 * Поэтому расчёт один и тот же везде: сообщения клиенту, стикер, задание
 * партнёру. Категория (фото/футболки/холсты) роли не играет.
 *
 * Записывают внесённую сумму не всегда, и без записи «половина» росла вместе
 * с заказом: в счёте было 500 из 1000, добавили допы на 500 — клиенту писали
 * «предоплата 750 внесена». Поэтому сумма из счёта запоминается
 * (prepayAsked, 19.12.2026) и дальше сама не меняется.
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
  /** Предоплата зафиксирована менеджером (true) или это ориентир 50% (false). */
  recorded: boolean;
}

/**
 * @param total          полная сумма заказа
 * @param prepaidAmount  фактически внесённая предоплата (null — ещё не вносили)
 * @param asked          предоплата из счёта клиенту (null — счёта не было)
 */
export function computePrepayment(
  total: number,
  prepaidAmount: number | null | undefined,
  asked?: number | null,
): Prepayment {
  const safeTotal = Math.max(0, Math.round(total));
  if (prepaidAmount === null || prepaidAmount === undefined) {
    // Заказ уменьшили до суммы счёта и ниже: писать «оплачен полностью» или
    // «к возврату» по непроверенным деньгам нельзя — снова половина.
    const prepaid = asked && asked < safeTotal ? asked : halfOf(safeTotal);
    return { prepaid, balanceDue: safeTotal - prepaid, recorded: false };
  }
  const prepaid = Math.max(0, Math.round(prepaidAmount));
  return { prepaid, balanceDue: safeTotal - prepaid, recorded: true };
}

/** Amount actually due; a suggested 50% deposit is not a received payment. */
export function actualBalanceDue(
  total: number,
  prepaidAmount: number | null | undefined,
  status?: string,
): number {
  if (status === 'PAID' || status === 'COMPLETED') return 0;
  return (
    Math.max(0, Math.round(total)) - Math.max(0, Math.round(prepaidAmount ?? 0))
  );
}

/** Поля заказа, от которых зависит сумма счёта. */
export interface AskedOrder {
  status?: string | null;
  totalOrder?: number | null;
  prepaidAmount?: number | null;
  prepayAsked?: number | null;
  prepayAskedAt?: Date | null;
  /** Счёт ушёл сам после «да» клиента. */
  invoiceSentAt?: Date | null;
  isMarketplacePrint?: boolean | null;
}

/**
 * Счёт уже у клиента — сама сумма больше не меняется. В «Обратился»
 * подтверждение готовят заранее, до ответа клиента, поэтому там новый текст
 * обновляет сумму, пока счёт не ушёл по-настоящему.
 */
export function askedIsFinal(order: AskedOrder): boolean {
  return (
    Boolean(order.prepayAsked && order.prepayAskedAt) &&
    (order.status !== 'LEAD' || Boolean(order.invoiceSentAt))
  );
}

function canAsk(order: AskedOrder): boolean {
  return (
    (order.prepaidAmount ?? null) === null &&
    (order.totalOrder ?? 0) > 0 &&
    !order.isMarketplacePrint
  );
}

/** Клиенту уходит счёт: что записать в заказ. null — записывать нечего. */
export function askedByMessage(
  order: AskedOrder,
  now: Date,
): { prepayAsked: number; prepayAskedAt: Date } | null {
  if (!canAsk(order) || askedIsFinal(order)) return null;
  return { prepayAsked: halfOf(order.totalOrder ?? 0), prepayAskedAt: now };
}

/**
 * Заказ взяли в работу, а счёт через CRM не отправляли (написали сами):
 * запоминаем половину суммы на этот момент. Первый счёт из CRM её уточнит.
 */
export function askedByStatus(
  order: AskedOrder,
  next: string,
): { prepayAsked: number } | null {
  if (!canAsk(order) || order.prepayAsked) return null;
  if (next === 'LEAD' || next === 'CANCELLED') return null;
  return { prepayAsked: halfOf(order.totalOrder ?? 0) };
}
