/**
 * Какие из заказов того же человека — его история, а какие идут рядом.
 *
 * Плашка «Клиент уже заказывал» показывала все остальные заказы человека,
 * и более поздние тоже. 12.12.2026 клиентка оставила на сайте две заявки
 * с разницей в две минуты (20261212-093 и -094): в первой CRM написала
 * «уже заказывал» и показала вторую, хотя раньше она у нас не заказывала.
 *
 * Поэтому делим:
 * • история — заказы с прошлых дней (по Москве), созданные раньше этого;
 *   только они делают человека «уже заказывавшим»;
 * • рядом — заказы того же дня и все более поздние. Это не история, но
 *   менеджеру их видеть нужно: часто это один заказ, разбитый на две
 *   заявки, и собрать и отправить его стоит вместе.
 */

/** Календарный день по Москве (UTC+3, без перехода на летнее время). */
export function moscowDay(at: Date): string {
  return new Date(at.getTime() + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function splitClientHistory<T extends { createdAt: Date }>(
  orders: readonly T[],
  targetCreatedAt: Date,
): { earlier: T[]; nearby: T[] } {
  const targetDay = moscowDay(targetCreatedAt);
  const earlier: T[] = [];
  const nearby: T[] = [];
  for (const order of orders) {
    const before =
      order.createdAt.getTime() < targetCreatedAt.getTime() &&
      moscowDay(order.createdAt) < targetDay;
    (before ? earlier : nearby).push(order);
  }
  return { earlier, nearby };
}
