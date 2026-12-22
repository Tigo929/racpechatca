import { orderNumberOfFolder } from 'src/order-photo/disk-cleanup';
import type { DiskItem } from 'src/yandex-disk/yandex-disk';

/**
 * Папка заказа холста на Яндекс.Диске (23.12.2026, просьба владельца).
 *
 * Макеты холстов весят сотни мегабайт, и слать их файлами неудобно.
 * Владелец работает в «4холсты/<номер заказа>», а подрядчику уходит ссылка
 * на эту папку. Проверка от ошибки: номер папки должен совпасть с номером
 * заказа — чужую папку CRM не откроет и не отправит.
 *
 * Правила здесь — без сети; на Диск ходит canvas-folder.service.ts.
 */

export const DEFAULT_CANVAS_ROOT = '/1Распечатка/2Ресеил/4холсты';

export type CanvasFolderState =
  /** Папка есть, в ней файлы — можно отправлять. */
  | 'ready'
  /** Папки с номером заказа нет. */
  | 'missing'
  /** Папка есть, но пустая: ещё не положили или Диск не догрузил. */
  | 'empty'
  /** Папок с этим номером несколько — которая верная, решает человек. */
  | 'duplicate'
  /** Диск не ответил или не подключён. */
  | 'error';

export interface CanvasFolderView {
  state: CanvasFolderState;
  /** Имя найденной папки. */
  name: string | null;
  /** Файлы внутри, вместе с вложенными папками. */
  files: string[];
  bytes: number;
  /** Ссылка, если папку уже открывали. */
  url: string | null;
  /** Строка со ссылкой, которая встанет в текст задания. */
  line: string | null;
  /** Что сказать человеку, когда отправлять нельзя. */
  problem: string | null;
}

/** Служебные файлы Windows и macOS: папка только с ними — пустая. */
const SERVICE_FILE = /^(thumbs\.db|desktop\.ini|\.ds_store|~\$.*|\._.*)$/i;

export function isServiceFile(name: string): boolean {
  return SERVICE_FILE.test(name.trim());
}

/**
 * Папки именно этого заказа: «20261222-253» и «20261222-253 картина».
 * «20261222-2531» и «253» — не он.
 */
export function foldersOfOrder(
  items: DiskItem[],
  numberOrder: string,
): DiskItem[] {
  return items.filter(
    (i) =>
      i.type === 'dir' &&
      (i.name.trim() === numberOrder ||
        orderNumberOfFolder(i.name) === numberOrder),
  );
}

/**
 * Папка, которую, похоже, назвали с ошибкой: «253» или «20261223-253»
 * вместо «20261222-253». Подсказываем, но сами не берём.
 */
export function similarFolder(
  items: DiskItem[],
  numberOrder: string,
): string | null {
  const tail = /(\d+)$/.exec(numberOrder)?.[1];
  if (!tail) return null;
  const same = new RegExp(`^(?:\\d+\\D)?0*${Number(tail)}(?!\\d)`);
  return (
    items.find((i) => i.type === 'dir' && same.test(i.name.trim()))?.name ??
    null
  );
}

/** Строка задания со ссылкой; ссылки ещё нет — так и пишем (для окна). */
export function folderLine(url: string | null): string {
  return `Макеты для печати (Яндекс Диск): ${url ?? 'ссылка появится при отправке'}`;
}
