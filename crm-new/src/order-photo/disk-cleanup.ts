import { EnumProductCategory, EnumStatus } from 'src/generated/prisma/enums';

/**
 * Уборка папок заказов на Яндекс.Диске (04.12.2026, просьба владельца).
 *
 * Сайт кладёт фото заказа в «1Входные фотки/<номер заказа>», обработанные
 * лежат в «2Выходные фотки». Диск синхронизируется на рабочий компьютер,
 * и папки копятся. Когда заказ готов, его папки больше не нужны — CRM
 * убирает их сама.
 *
 * До 19.12.2026 папка ждала отправки клиенту. Владелец: «делай сразу,
 * когда статус готов».
 *
 * Правила здесь — чистые функции, без сети и базы, чтобы их можно было
 * проверить тестами.
 */

/**
 * Фото: «Готов» — напечатано и проверено. Всё, что дальше по пути
 * («Отгрузка создана», «Отправлен», «Оплачен»), — тоже.
 */
const PHOTO_DONE: EnumStatus[] = [
  EnumStatus.READY,
  EnumStatus.SHIPMENT_CREATED,
  EnumStatus.SENT,
  EnumStatus.PAID,
  EnumStatus.DONE,
  EnumStatus.READY_FOR_REVIEW,
  EnumStatus.COMPLETED,
];

/**
 * Футболки и холсты: SENT у них — «передан в производство», фото ещё
 * нужны. «Оплачен» сюда не входит: оплатить могут и до печати. Кроме
 * холста: его закрывают только после передачи подрядчику, а отгрузки
 * у него теперь нет (fulfillment.ts).
 */
const PRODUCTION_DONE: EnumStatus[] = [
  EnumStatus.READY,
  EnumStatus.SHIPMENT_CREATED,
  EnumStatus.DONE,
  EnumStatus.READY_FOR_REVIEW,
  EnumStatus.COMPLETED,
];

/**
 * Пять минут на передумать: статус поставили по ошибке и вернули — папка
 * цела.
 */
export const DISK_CLEANUP_GRACE_MS = 5 * 60 * 1000;

/**
 * Папка появилась уже после «Готов» — это перепечатка: брак находят,
 * когда раскладывают заказ. Даём сутки напечатать.
 */
export const DISK_CLEANUP_REPRINT_MS = 24 * 60 * 60 * 1000;

/** Заказ напечатан — его файлы больше не нужны. */
export function isOrderDone(category: string | null, status: string): boolean {
  if (category === EnumProductCategory.CANVAS && status === EnumStatus.PAID)
    return true;
  const done =
    category === EnumProductCategory.TSHIRT ||
    category === EnumProductCategory.CANVAS
      ? PRODUCTION_DONE
      : PHOTO_DONE;
  return done.includes(status as EnumStatus);
}

export interface CleanupOrder {
  numberOrder: string;
  productCategory: string | null;
  status: string;
  statusChangedAt: Date | null;
  updatedAt: Date;
}

/**
 * Можно ли убирать папку заказа прямо сейчас. folderCreatedAt — когда
 * папка появилась на Диске; null — неизвестно, тогда решает только статус.
 */
export function canCleanUp(
  order: CleanupOrder,
  folderCreatedAt: Date | null,
  now: Date,
): boolean {
  if (!isOrderDone(order.productCategory, order.status)) return false;
  const since = order.statusChangedAt ?? order.updatedAt;
  if (now.getTime() - since.getTime() < DISK_CLEANUP_GRACE_MS) return false;
  if (folderCreatedAt && folderCreatedAt > since) {
    return now.getTime() - folderCreatedAt.getTime() >= DISK_CLEANUP_REPRINT_MS;
  }
  return true;
}

/**
 * Номер заказа из имени папки: «20261203-026» и «20261203-026-3 копии
 * каждой фотки» — это заказ 20261203-026. Цифра сразу после номера
 * значит другой заказ (…-0261), такую папку не трогаем. Не похоже на
 * номер — папка чужая, тоже не трогаем.
 */
export function orderNumberOfFolder(name: string): string | null {
  const m = /^(\d{8}-\d+)(?!\d)/.exec(name.trim());
  return m ? m[1] : null;
}

/** Корневые папки уборки из настройки: через запятую или с новой строки. */
export function cleanupRoots(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(/[,\n]/)
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}
