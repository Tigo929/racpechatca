import { baseCodeOf, type OzonCardAiCheck, type OzonCatalogProduct } from '../../api/ozonProductCatalog';

/**
 * Чек-лист «карточка обработана ИИ» (просьба владельца 22.12.2026).
 *
 * Карточка здесь та же, что строка «Моих товаров»: все размеры и цвета
 * одного принта. Обрабатывают её целиком, поэтому и галочка одна на принт.
 */

/** Код карточки → когда отметили. */
export function aiCheckMap(list: OzonCardAiCheck[]): Map<string, string> {
  return new Map(list.map((check) => [check.code, check.checkedAt]));
}

/**
 * Сколько карточек уже обработано из всех живых.
 *
 * Архив не считаем: товары там не продаются, и вечный хвост
 * необработанных архивных карточек только мешал бы видеть, сколько осталось.
 */
export function aiProgress(
  products: OzonCatalogProduct[],
  checks: Map<string, string>,
): { done: number; total: number } {
  const codes = new Set<string>();
  for (const product of products) {
    if (!product.archived) codes.add(baseCodeOf(product.offerId));
  }
  let done = 0;
  for (const code of codes) if (checks.has(code)) done++;
  return { done, total: codes.size };
}

/** Новый список отметок после щелчка — для мгновенного отклика экрана. */
export function applyAiCheck(
  list: OzonCardAiCheck[],
  code: string,
  done: boolean,
  now: Date = new Date(),
): OzonCardAiCheck[] {
  if (!done) return list.filter((check) => check.code !== code);
  if (list.some((check) => check.code === code)) return list;
  return [...list, { code, checkedAt: now.toISOString() }];
}

/** Дата отметки коротко: «22.12». */
export function checkedAtLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', timeZone: 'Europe/Moscow' });
}
