import type { ProductDay, ProductKey, ProductRow, ProductTotals } from '../../types/three-products';
import { formatCount, formatMoney, plural } from './analytics-view';

/** Подписи, цвета и мелкая математика экрана «Три товара» — без разметки. */

/**
 * Цвет закреплён за товаром и одинаков на всём экране. Тройка проверена на
 * различимость при дальтонизме; сам цвет нигде не несёт смысл в одиночку —
 * рядом всегда название.
 */
export const PRODUCTS: Record<ProductKey, { label: string; color: string }> = {
  PHOTO: { label: 'Фотографии', color: '#257de0' },
  CANVAS: { label: 'Холсты', color: '#f47230' },
  TSHIRT: { label: 'Футболки', color: '#00b894' },
};

export type DayMetric = 'clicks' | 'leads' | 'spend';

export const DAY_METRICS: { key: DayMetric; label: string; format: (v: number) => string }[] = [
  { key: 'clicks', label: 'Переходы', format: formatCount },
  { key: 'leads', label: 'Заявки', format: formatCount },
  { key: 'spend', label: 'Расход', format: formatMoney },
];

const MONTHS_SHORT = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

/** «17 дек». */
export function dayLabel(iso: string): string {
  const [, m, d] = iso.split('-').map(Number);
  return `${d} ${MONTHS_SHORT[m - 1]}`;
}

/**
 * Верх шкалы: круглое число не ниже максимума, у которого и половина круглая
 * (её подписываем второй линией).
 */
export function niceMax(max: number): number {
  if (max <= 2) return 2;
  const pow = 10 ** Math.floor(Math.log10(max));
  const steps = pow === 1 ? [2, 4, 6, 8, 10] : [1, 2, 3, 4, 5, 6, 8, 10];
  return (steps.find((s) => s * pow >= max) ?? 10) * pow;
}

/** Одна шкала на три графика: иначе 5 переходов у холстов выглядят как 40 у фото. */
export function sharedMax(products: { days: ProductDay[] }[], metric: DayMetric): number {
  return niceMax(Math.max(0, ...products.flatMap((p) => p.days.map((d) => d[metric]))));
}

export type ResultTone = 'green' | 'amber' | 'red' | 'gray';

/** Ниже этой суммы расход без заявок — ещё шум, а не вывод (та же граница, что на экране «Реклама»). */
const NOISE_SPEND = 500;

export function resultVerdict(t: ProductTotals): { tone: ResultTone; text: string } {
  if (t.spend === 0 && t.leads === 0) return { tone: 'gray', text: 'рекламы не было' };
  if (t.leads === 0) return t.spend >= NOISE_SPEND ? { tone: 'red', text: 'заявок пока нет' } : { tone: 'gray', text: 'мало данных' };
  if (t.resultNow >= 0) return { tone: 'green', text: 'окупается' };
  if (t.resultIfAllPaid >= 0) return { tone: 'amber', text: 'окупится, если оплатят' };
  return { tone: 'red', text: 'в минусе' };
}

/** Изменение в процентах; null — сравнивать не с чем. */
export function changePercent(before: number | null, after: number | null): number | null {
  if (!before || after === null) return null;
  return Math.round(((after - before) / before) * 100);
}

export function formatTenth(v: number): string {
  return v.toLocaleString('ru-RU', { maximumFractionDigits: 1 });
}

/** Меньше стольких заявок в неделе после — разница ещё может быть случайной. */
export const FEW_LEADS = 8;

export function fewLeads(products: ProductRow[]): boolean {
  return products.some((p) => p.after !== null && p.after.leads < FEW_LEADS);
}

/** Переходы были, а расхода нет: у кампании оплата за заявку, деньги списываются рывками. */
export function hasFreeClicks(products: ProductRow[], today: string): boolean {
  return products.some((p) => p.days.some((d) => d.date !== today && d.clicks > 0 && d.spend === 0));
}

export const ordersWord = (n: number) => plural(n, 'заказ', 'заказа', 'заказов');
