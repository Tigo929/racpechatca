import type { CloudCount, CloudLink } from './cloud-link';

/**
 * Сколько фотографий в папке клиента.
 *
 * Файлы не скачиваем — читаем только список. У Яндекс.Диска для этого есть
 * открытый API, у Облака Mail — такой же, у Google Диска — страница
 * встроенного просмотра папки. Доступы не нужны: папку клиент сам открыл
 * по ссылке.
 *
 * Адрес запроса всегда собираем сами из номера папки. Ссылку клиента как
 * есть не открываем: это чужой адрес, и ходить по нему с нашего сервера
 * нельзя.
 */

export interface HttpAnswer {
  status: number;
  body: string;
}

/** Запрос наружу. Бросает исключение, если до облака не достучались. */
export type CloudGet = (url: string, timeoutMs: number) => Promise<HttpAnswer>;

/** Папка закрыта, удалена или ссылка набрана с ошибкой. */
class Closed extends Error {}
/** Облако не ответило — через минуту может ответить. */
class Temporary extends Error {}

const PHOTO_EXT =
  /\.(?:jpe?g|jfif|png|heic|heif|webp|avif|tiff?|bmp|dng|cr2|cr3|nef|arw|raf)$/iu;
const VIDEO_EXT = /\.(?:mov|mp4|m4v|avi|mkv|3gp|webm|mts)$/iu;
const ARCHIVE_EXT = /\.(?:zip|rar|7z|tar|gz)$/iu;

/** Предохранители: чужая папка может оказаться целым диском. */
const MAX_DEPTH = 6;
const MAX_REQUESTS = 200;
const REQUEST_MS = 9_000;

type Kind = 'photo' | 'video' | 'archive' | 'other';

export function fileKind(name: string, mime = ''): Kind {
  if (mime.startsWith('image/') || PHOTO_EXT.test(name)) return 'photo';
  if (mime.startsWith('video/') || VIDEO_EXT.test(name)) return 'video';
  if (ARCHIVE_EXT.test(name) || /zip|rar|7z|compressed/iu.test(mime)) {
    return 'archive';
  }
  return 'other';
}

interface Entry {
  name: string;
  mime: string;
  /** Для вложенной папки — чем её открыть. Пусто у файла. */
  folder?: string;
}

/** Одно облако: корень папки и чтение списка. */
interface Reader {
  root: string;
  list(folder: string): Promise<Entry[]>;
}

type Fetch = (url: string) => Promise<string>;

// ── Яндекс.Диск ──────────────────────────────────────────────────────────

const YANDEX_PAGE = 1000;

interface YandexItem {
  type?: string;
  name?: string;
  path?: string;
  mime_type?: string;
  media_type?: string;
}
interface YandexAnswer extends YandexItem {
  _embedded?: { total?: number; items?: YandexItem[] };
}

const yandexMime = (item: YandexItem): string =>
  item.mime_type ||
  (item.media_type === 'image' || item.media_type === 'video'
    ? `${item.media_type}/*`
    : '');

function yandexReader(url: URL, fetch: Fetch): Reader | null {
  const hash = url.searchParams.get('hash');
  const match = /^\/(d|i)\/([^/]+)(\/.*)?$/u.exec(url.pathname);
  // Без номера папки это адрес внутри чужого Диска — открыт только хозяину.
  if (!match && !hash) {
    if (url.pathname.startsWith('/client')) throw new Closed();
    return null;
  }
  const key = match ? `${url.origin}/${match[1]}/${match[2]}` : (hash ?? '');
  return {
    root: match?.[3] ? decodeURIComponent(match[3]).replace(/\/$/u, '') : '',
    async list(folder) {
      const entries: Entry[] = [];
      for (let offset = 0; ; offset += YANDEX_PAGE) {
        const query = new URLSearchParams({
          public_key: key,
          limit: String(YANDEX_PAGE),
          offset: String(offset),
          fields: [
            'type',
            'name',
            'mime_type',
            'media_type',
            '_embedded.total',
            ...['type', 'name', 'path', 'mime_type', 'media_type'].map(
              (f) => `_embedded.items.${f}`,
            ),
          ].join(','),
        });
        if (folder) query.set('path', folder);
        const body = JSON.parse(
          await fetch(
            `https://cloud-api.yandex.net/v1/disk/public/resources?${query.toString()}`,
          ),
        ) as YandexAnswer;
        // Ссылка на один файл, а не на папку.
        if (body.type === 'file') {
          return [{ name: body.name ?? '', mime: yandexMime(body) }];
        }
        const items = body._embedded?.items ?? [];
        for (const item of items) {
          entries.push({
            name: item.name ?? '',
            mime: yandexMime(item),
            ...(item.type === 'dir' && item.path ? { folder: item.path } : {}),
          });
        }
        const total = body._embedded?.total ?? 0;
        if (items.length === 0 || offset + items.length >= total) {
          return entries;
        }
      }
    },
  };
}

// ── Google Диск ──────────────────────────────────────────────────────────

const HTML_ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
};

function googleReader(url: URL, fetch: Fetch): Reader | null {
  const id =
    /\/folders\/([\w-]+)/u.exec(url.pathname)?.[1] ??
    (/^\/(?:open|folderview|embeddedfolderview)$/u.test(url.pathname)
      ? url.searchParams.get('id')
      : null);
  if (!id || !/^[\w-]+$/u.test(id)) return null;
  return {
    root: id,
    async list(folder) {
      const html = await fetch(
        `https://drive.google.com/embeddedfolderview?id=${folder}`,
      );
      return html
        .split('class="flip-entry"')
        .slice(1)
        .map((chunk) => {
          const sub = /\/drive\/(?:u\/\d+\/)?folders\/([\w-]+)/u.exec(chunk);
          const name = /flip-entry-title">([^<]*)</u.exec(chunk)?.[1] ?? '';
          return {
            name: name.replace(/&(?:amp|lt|gt|quot|#39);/gu, (e) =>
              e in HTML_ENTITIES ? HTML_ENTITIES[e] : e,
            ),
            mime: /\/type\/([\w.+-]+\/[\w.+-]+)/u.exec(chunk)?.[1] ?? '',
            ...(sub ? { folder: sub[1] } : {}),
          };
        });
    },
  };
}

// ── Облако Mail ──────────────────────────────────────────────────────────

const MAILRU_PAGE = 500;

interface MailruItem {
  name?: string;
  kind?: string;
  weblink?: string;
}

function mailruReader(url: URL, fetch: Fetch): Reader | null {
  const path = /^\/public\/(.+?)\/?$/u.exec(url.pathname)?.[1];
  if (!path) return null;
  return {
    root: decodeURIComponent(path),
    async list(folder) {
      const entries: Entry[] = [];
      const weblink = folder.split('/').map(encodeURIComponent).join('/');
      for (let offset = 0; ; offset += MAILRU_PAGE) {
        const body = JSON.parse(
          await fetch(
            `https://cloud.mail.ru/api/v4/public/list?weblink=${weblink}&sort=name&order=asc&offset=${offset}&limit=${MAILRU_PAGE}&version=4`,
          ),
        ) as MailruItem & {
          count?: { files?: number; folders?: number };
          list?: MailruItem[];
        };
        if (body.kind === 'file') return [{ name: body.name ?? '', mime: '' }];
        const items = body.list ?? [];
        for (const item of items) {
          entries.push({
            name: item.name ?? '',
            mime: '',
            ...(item.kind === 'folder' && item.weblink
              ? { folder: item.weblink }
              : {}),
          });
        }
        const total = (body.count?.files ?? 0) + (body.count?.folders ?? 0);
        if (items.length === 0 || offset + items.length >= total) {
          return entries;
        }
      }
    },
  };
}

// ── Пересчёт ─────────────────────────────────────────────────────────────

interface Tally {
  photos: number;
  videos: number;
  archives: number;
}

/**
 * Пересчитать папку, уложившись в `budgetMs`.
 *
 * Никогда не бросает исключений: заявка важнее пересчёта, и сбой облака не
 * должен её задеть.
 */
export async function countCloudPhotos(
  link: CloudLink,
  get: CloudGet,
  budgetMs: number,
): Promise<CloudCount> {
  const deadline = Date.now() + budgetMs;
  let requests = 0;

  const fetchOnce = async (url: string): Promise<string> => {
    const left = deadline - Date.now();
    if (left <= 0 || ++requests > MAX_REQUESTS) throw new Temporary();
    let answer: HttpAnswer;
    try {
      answer = await get(url, Math.min(left, REQUEST_MS));
    } catch {
      throw new Temporary();
    }
    if (answer.status === 200) return answer.body;
    // Google уводит закрытую папку на страницу входа (302).
    if (answer.status >= 300 && answer.status < 500 && answer.status !== 429) {
      throw new Closed();
    }
    throw new Temporary();
  };
  // Одна осечка сети — не повод оставлять заявку без количества.
  const fetch: Fetch = (url) =>
    fetchOnce(url).catch((error: unknown) => {
      if (error instanceof Temporary) return fetchOnce(url);
      throw error;
    });

  try {
    const url = new URL(link.url);
    const reader =
      link.provider === 'yandex'
        ? yandexReader(url, fetch)
        : link.provider === 'google'
          ? googleReader(url, fetch)
          : link.provider === 'mailru'
            ? mailruReader(url, fetch)
            : null;
    if (!reader) return { status: 'unsupported' };

    const folders: { name: string; photos: number }[] = [];
    const walk = async (folder: string, depth: number): Promise<Tally> => {
      const tally: Tally = { photos: 0, videos: 0, archives: 0 };
      for (const entry of await reader.list(folder)) {
        if (entry.folder) {
          if (depth >= MAX_DEPTH) throw new Temporary();
          const inner = await walk(entry.folder, depth + 1);
          tally.photos += inner.photos;
          tally.videos += inner.videos;
          tally.archives += inner.archives;
          if (depth === 0 && inner.photos > 0) {
            folders.push({ name: entry.name, photos: inner.photos });
          }
          continue;
        }
        const kind = fileKind(entry.name, entry.mime);
        if (kind === 'photo') tally.photos++;
        if (kind === 'video') tally.videos++;
        if (kind === 'archive') tally.archives++;
      }
      return tally;
    };

    const total = await walk(reader.root, 0);
    if (total.photos === 0) {
      return { status: total.archives > 0 ? 'archive' : 'empty' };
    }
    return { status: 'ok', ...total, folders };
  } catch (error) {
    return { status: error instanceof Closed ? 'closed' : 'failed' };
  }
}
