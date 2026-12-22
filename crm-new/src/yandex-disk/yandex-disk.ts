/**
 * Яндекс.Диск владельца: список папки, удаление в Корзину, ссылка.
 *
 * Токен — тот же, которым сайт клал фото на Диск (YANDEX_DISK_TOKEN).
 * Читаем его при каждом запросе: сменили на сервере — ничего
 * пересобирать не нужно.
 */

const API = 'https://cloud-api.yandex.net/v1/disk';
const TIMEOUT_MS = 20_000;
const PAGE = 500;

export interface DiskItem {
  name: string;
  type: string;
  created?: string;
  size?: number;
  public_url?: string;
}

function token(): string {
  return (process.env.YANDEX_DISK_TOKEN ?? '').trim();
}

export function isDiskConfigured(): boolean {
  return Boolean(token());
}

function request(path: string, method = 'GET'): Promise<Response> {
  return fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `OAuth ${token()}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

/** Содержимое папки на Диске, все страницы. Нет папки — пустой список. */
export async function listDisk(root: string): Promise<DiskItem[]> {
  const items: DiskItem[] = [];
  const fields = ['name', 'type', 'created', 'size', 'public_url']
    .map((f) => `_embedded.items.${f}`)
    .concat('_embedded.total')
    .join(',');
  for (let offset = 0; ; offset += PAGE) {
    const res = await request(
      `/resources?path=${encodeURIComponent(root)}` +
        `&limit=${PAGE}&offset=${offset}&fields=${fields}`,
    );
    if (res.status === 404) return items;
    if (!res.ok) {
      throw new Error(`Диск ответил ${res.status} на список ${root}`);
    }
    const body = (await res.json()) as {
      _embedded?: { items?: DiskItem[]; total?: number };
    };
    const page = body._embedded?.items ?? [];
    items.push(...page);
    const total = body._embedded?.total ?? items.length;
    if (page.length === 0 || items.length >= total) return items;
  }
}

/** В Корзину Диска (permanently=false), не насовсем. */
export async function trashOnDisk(path: string): Promise<void> {
  const res = await request(
    `/resources?path=${encodeURIComponent(path)}&permanently=false`,
    'DELETE',
  );
  // 204 — удалено, 202 — Диск удаляет большую папку сам, 404 — уже нет.
  if (res.status === 204 || res.status === 202 || res.status === 404) return;
  throw new Error(`Диск ответил ${res.status}`);
}

/**
 * Открывает папку по ссылке и отвечает этой ссылкой. Уже открытая остаётся
 * с прежней ссылкой: повторная отправка даёт подрядчику тот же адрес.
 */
export async function publishOnDisk(path: string): Promise<string> {
  const query = `path=${encodeURIComponent(path)}`;
  const res = await request(`/resources/publish?${query}`, 'PUT');
  if (!res.ok) throw new Error(`Диск ответил ${res.status} на открытие папки`);
  const meta = await request(`/resources?${query}&limit=0&fields=public_url`);
  if (!meta.ok) throw new Error(`Диск ответил ${meta.status} на ссылку`);
  const { public_url: url } = (await meta.json()) as { public_url?: string };
  if (!url) throw new Error('Диск не дал ссылку на папку');
  return url;
}
