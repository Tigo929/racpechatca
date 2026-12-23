/**
 * Готовый макет — сразу в папку заказа: «<папка>/<номер>/<номер>.png»
 * (23.12.2026, просьба владельца: он делал такие папки руками).
 *
 * Сайт не может писать на диск сам: браузер требует, чтобы папку один раз
 * выбрал человек. Выбор запоминаем в этом браузере. Сам рабочий стол
 * Chrome и Edge выбрать не дают — только папку на нём.
 */

/** Чего ещё нет в описании DOM: разрешения и окно выбора папки. */
interface Folder extends FileSystemDirectoryHandle {
  queryPermission(options: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission(options: { mode: 'readwrite' }): Promise<PermissionState>;
}
type FolderPicker = (options: {
  id: string;
  mode: 'readwrite';
  startIn: 'desktop';
}) => Promise<Folder>;

export type { Folder };

const picker = () =>
  (window as { showDirectoryPicker?: FolderPicker }).showDirectoryPicker;

/** Телефон, Safari и Firefox так не умеют — там обычное скачивание. */
export const canUseFolder = (): boolean => typeof picker() === 'function';

// ── память о выбранной папке ─────────────────────────────────────────

const DB = 'crm-files';
const STORE = 'folders';
const KEY = 'layouts';

/** Ссылку на папку браузер хранит только в IndexedDB, не в localStorage. */
function store<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error ?? new Error('IndexedDB'));
    open.onsuccess = () => {
      const db = open.result;
      const request = run(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => {
        resolve(request.result);
        db.close();
      };
      request.onerror = () => {
        reject(request.error ?? new Error('IndexedDB'));
        db.close();
      };
    };
  });
}

export async function rememberedFolder(): Promise<Folder | null> {
  if (!canUseFolder()) return null;
  try {
    return (
      (await store<Folder | undefined>('readonly', (s) => s.get(KEY))) ?? null
    );
  } catch {
    // Память браузера закрыта — спросим папку ещё раз.
    return null;
  }
}

// ── выбор и запись ───────────────────────────────────────────────────

/** null — человек закрыл окно выбора. */
export async function pickFolder(): Promise<Folder | null> {
  let folder: Folder;
  try {
    folder = await picker()!({
      id: 'layouts',
      mode: 'readwrite',
      startIn: 'desktop',
    });
  } catch (error) {
    if ((error as Error).name === 'AbortError') return null;
    throw error;
  }
  // Не запомнилась — не беда: файл всё равно ляжет, спросим в другой раз.
  await store('readwrite', (s) => s.put(folder, KEY)).catch(() => undefined);
  return folder;
}

/**
 * Можно ли писать в папку. Спрашивать надо сразу по клику: пока макет
 * собирается, браузер забывает о нажатии и вопрос уже не покажет.
 */
export async function allowWriting(folder: Folder): Promise<boolean> {
  const mode = { mode: 'readwrite' } as const;
  if ((await folder.queryPermission(mode)) === 'granted') return true;
  return (await folder.requestPermission(mode)) === 'granted';
}

/** Windows не принимает в именах эти знаки. */
const safe = (name: string) => name.replace(/[\\/:*?"<>|]+/g, '-').trim();

/** Кладёт файл в папку заказа. Прежний файл с тем же именем заменяется. */
export async function saveToOrderFolder(
  folder: Folder,
  orderNumber: string,
  fileName: string,
  blob: Blob,
): Promise<string> {
  const order = await folder.getDirectoryHandle(safe(orderNumber), {
    create: true,
  });
  const file = await order.getFileHandle(safe(fileName), { create: true });
  const writer = await file.createWritable();
  await writer.write(blob);
  await writer.close();
  return `${folder.name} → ${order.name} → ${file.name}`;
}
