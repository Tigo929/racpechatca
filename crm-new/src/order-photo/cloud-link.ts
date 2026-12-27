/**
 * Ссылка клиента на папку с фотографиями: какое это облако и что внутри.
 *
 * Клиент на сайте вместо загрузки присылает ссылку. Раньше такая заявка
 * приходила пустой: ни позиции, ни количества, — менеджер открывал папку,
 * считал файлы и вписывал товар руками, а клиент тем временем получал
 * «уточним состав заказа» и просьбу прислать фотографии ещё раз
 * (27.12.2026, заказ 372). Теперь папку пересчитывает CRM.
 *
 * Здесь только разбор текста — без сети и базы. Запросы в
 * cloud-count.ts, связь с заказом — в cloud-photos.service.ts.
 */

export type CloudProvider = 'yandex' | 'google' | 'mailru' | 'other';

export interface CloudLink {
  provider: CloudProvider;
  /** Ссылка целиком — её открывает менеджер. */
  url: string;
  /** Как назвать облако человеку. */
  label: string;
}

const URL_RE = /https?:\/\/[^\s<>"'«»]+/giu;
const YANDEX_HOST = /^(?:disk\.(?:360\.)?yandex\.[a-z.]{2,6}|yadi\.sk)$/i;

/** Облака, которые узнаём, но пересчитать сами не можем. */
const OTHER_CLOUDS: readonly (readonly [RegExp, string])[] = [
  [/^(?:photos\.app\.goo\.gl|photos\.google\.com)$/i, 'Google Фото'],
  [/^(?:[a-z-]+\.)?icloud\.com$/i, 'iCloud'],
  [/^(?:www\.)?dropbox\.com$/i, 'Dropbox'],
  [/^(?:1drv\.ms|onedrive\.live\.com)$/i, 'OneDrive'],
];

function classify(url: string): CloudLink | null {
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return null;
  }
  if (YANDEX_HOST.test(host)) {
    return { provider: 'yandex', url, label: 'Яндекс.Диск' };
  }
  if (host === 'drive.google.com') {
    return { provider: 'google', url, label: 'Google Диск' };
  }
  if (host === 'cloud.mail.ru') {
    return { provider: 'mailru', url, label: 'Облако Mail' };
  }
  const other = OTHER_CLOUDS.find(([re]) => re.test(host));
  return other ? { provider: 'other', url, label: other[1] } : null;
}

/** Первая ссылка на облако в тексте: комментарий клиента или примечание. */
export function findCloudLink(
  text: string | null | undefined,
): CloudLink | null {
  for (const match of (text ?? '').matchAll(URL_RE)) {
    // Точка или скобка в конце — знаки предложения, а не часть адреса.
    const link = classify(match[0].replace(/[),.;!?\]]+$/u, ''));
    if (link) return link;
  }
  return null;
}

/** Чем кончился пересчёт папки. */
export type CloudCount =
  | {
      status: 'ok';
      photos: number;
      /** Вложенные папки первого уровня: ими часто делят форматы. */
      folders: { name: string; photos: number }[];
      videos: number;
      archives: number;
    }
  /** closed — нет доступа; failed — облако не ответило, можно повторить. */
  | { status: 'closed' | 'archive' | 'unsupported' | 'empty' | 'failed' };

const LINE_PREFIX = '📂 Фото по ссылке:';
const COUNTED_RE = /^📂 Фото по ссылке: (\d+) шт/u;
const PENDING_TEXT = 'считаем…';
const CLOSED_TEXT = 'папка не открывается';

const UNCOUNTED: Record<Exclude<CloudCount['status'], 'ok'>, string> = {
  closed: `не посчитаны — ${CLOSED_TEXT}, попросите клиента дать доступ по ссылке`,
  archive: 'не посчитаны — там архив, распакуйте и впишите количество',
  unsupported:
    'не посчитаны — такую ссылку CRM не читает, откройте и впишите количество',
  empty: 'не посчитаны — фотографий в папке нет',
  failed: 'не посчитаны — облако не ответило, нажмите «Посчитать»',
};

/** «Считаем…» — пока пересчёт идёт в фоне. */
export function cloudPendingLine(link: CloudLink): string {
  return `${LINE_PREFIX} ${PENDING_TEXT} (${link.label})`;
}

const MAX_FOLDERS_IN_LINE = 6;

/** Итог пересчёта одной строкой примечания. */
export function cloudCountLine(link: CloudLink, count: CloudCount): string {
  if (count.status !== 'ok') {
    return `${LINE_PREFIX} ${UNCOUNTED[count.status]} (${link.label})`;
  }
  const parts = [`${LINE_PREFIX} ${count.photos} шт (${link.label})`];
  if (count.folders.length > 0) {
    const shown = count.folders
      .slice(0, MAX_FOLDERS_IN_LINE)
      // Перенос в имени папки разорвал бы строку примечания надвое.
      .map((f) => `«${f.name.replace(/\s+/gu, ' ').slice(0, 40)}» ${f.photos}`);
    const rest = count.folders.length - shown.length;
    parts.push(
      `по папкам: ${shown.join(', ')}${rest > 0 ? ` и ещё ${rest}` : ''}`,
    );
  }
  const skipped = [
    count.videos > 0 ? `видео — ${count.videos}` : null,
    count.archives > 0 ? `архивы — ${count.archives}` : null,
  ].filter(Boolean);
  if (skipped.length > 0) parts.push(`не считали: ${skipped.join(', ')}`);
  return parts.join('; ');
}

/**
 * Строка о пересчёте в примечании — ровно одна: повторный пересчёт
 * заменяет прежнюю, а не дописывает вторую.
 */
export function withCloudLine(
  note: string | null | undefined,
  line: string,
): string {
  const lines = (note ?? '').split('\n');
  const index = lines.findIndex((row) => row.trim().startsWith(LINE_PREFIX));
  if (index < 0) return [(note ?? '').trim(), line].filter(Boolean).join('\n');
  return lines.map((row, i) => (i === index ? line : row)).join('\n');
}

export interface CloudNoteState {
  /** Сколько фотографий насчитали; null — не посчитаны. */
  photos: number | null;
  pending: boolean;
  /** Папка не открывается: клиенту нужно дать доступ. */
  closed: boolean;
}

/** Что про папку уже записано в примечании. Строки нет — null. */
export function cloudStateFromNote(
  note: string | null | undefined,
): CloudNoteState | null {
  const line = (note ?? '')
    .split('\n')
    .map((row) => row.trim())
    .find((row) => row.startsWith(LINE_PREFIX));
  if (!line) return null;
  const counted = COUNTED_RE.exec(line);
  return {
    photos: counted ? Number(counted[1]) : null,
    pending: line.includes(PENDING_TEXT),
    closed: line.includes(CLOSED_TEXT),
  };
}

/**
 * Минимальный заказ печати фото, ₽.
 *
 * Правило сайта (`MIN_PHOTO_ORDER` в web-photo, решение владельца
 * 14.12.2026). Форма проверяет его сама, но сумму заявки по ссылке она не
 * знает — здесь её узнаём первыми. Менять только вместе с сайтом.
 */
export const MIN_PHOTO_ORDER = 500;

/** Сколько ₽ не хватает до минимального заказа. 0 — хватает или суммы нет. */
export function photoOrderShortfall(printSum: number): number {
  if (!Number.isFinite(printSum) || printSum <= 0) return 0;
  return Math.max(0, MIN_PHOTO_ORDER - printSum);
}

/** Товар заявки из примечания: его пишет туда сама CRM при приёме. */
export function leadProductFromNote(
  note: string | null | undefined,
): { name: string; slug: string; matte: boolean } | null {
  const text = note ?? '';
  const name = /^Товар: (.+)$/mu.exec(text)?.[1]?.trim();
  const slug = /^Slug: ([a-z0-9-]+)\s*$/mu.exec(text)?.[1];
  if (!name || !slug) return null;
  return { name, slug, matte: /^Бумага: матовая/mu.test(text) };
}
