/**
 * Фотографии по ссылке: где папка и сколько в ней снимков.
 *
 * Считает сервер и пишет итог строкой в примечание. Разбор ссылки и строки
 * тот же, что в crm-new/src/order-photo/cloud-link.ts, — менять вместе.
 */

export const CLOUD_LINE_PREFIX = '📂 Фото по ссылке:';

const URL_RE = /https?:\/\/[^\s<>"'«»]+/giu;
const CLOUD_HOST =
  /^(?:disk\.(?:360\.)?yandex\.[a-z.]{2,6}|yadi\.sk|drive\.google\.com|cloud\.mail\.ru|photos\.app\.goo\.gl|photos\.google\.com|(?:[a-z-]+\.)?icloud\.com|(?:www\.)?dropbox\.com|1drv\.ms|onedrive\.live\.com)$/i;

export function cloudLink(note: string | null | undefined): string | null {
  for (const match of (note ?? '').matchAll(URL_RE)) {
    const url = match[0].replace(/[),.;!?\]]+$/u, '');
    try {
      if (CLOUD_HOST.test(new URL(url).hostname)) return url;
    } catch {
      // Обрывок адреса — не ссылка, смотрим дальше.
    }
  }
  return null;
}

export interface CloudPhotos {
  url: string;
  /** Сколько насчитали; null — не посчитаны. */
  photos: number | null;
  /** Итог словами, без повтора заголовка. Пусто — ещё не считали. */
  text: string;
}

export function cloudPhotos(order: {
  note?: string | null;
  productCategory?: string | null;
}): CloudPhotos | null {
  if (order.productCategory !== 'PHOTO') return null;
  const url = cloudLink(order.note);
  if (!url) return null;
  const line = (order.note ?? '')
    .split('\n')
    .map((row) => row.trim())
    .find((row) => row.startsWith(CLOUD_LINE_PREFIX));
  const text = line?.slice(CLOUD_LINE_PREFIX.length).trim() ?? '';
  const counted = /^(\d+) шт/u.exec(text);
  return { url, photos: counted ? Number(counted[1]) : null, text };
}
