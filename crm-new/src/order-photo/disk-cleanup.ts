import { EnumProductCategory, EnumStatus } from 'src/generated/prisma/enums';

/**
 * Уборка папок заказов на Яндекс.Диске (04.12.2026, просьба владельца).
 *
 * Сайт кладёт фото заказа в «1Входные фотки/<номер заказа>», обработанные
 * лежат в «2Выходные фотки». Диск синхронизируется на рабочий компьютер,
 * и папки копятся. Когда заказ отдан клиенту, его папки больше не нужны —
 * CRM убирает их сама.
 *
 * Правила здесь — чистые функции, без сети и базы, чтобы их можно было
 * проверить тестами.
 */

/**
 * Фото: «Отправлен» у доставки и «Выдан клиенту» у самовывоза — это один
 * статус SENT; самовывоз иногда сразу ставят «Оплачен». Всё, что дальше
 * по пути, — тоже отдано.
 */
const PHOTO_HANDED: EnumStatus[] = [
  EnumStatus.SENT,
  EnumStatus.PAID,
  EnumStatus.DONE,
  EnumStatus.READY_FOR_REVIEW,
  EnumStatus.COMPLETED,
];

/**
 * Футболки и холсты: SENT у них — «передан в производство», фото ещё
 * нужны. Отдан клиенту — отгрузка создана и дальше. «Оплачен» сюда не
 * входит: оплатить могут и до печати. Кроме холста: его закрывают только
 * после передачи подрядчику, а отгрузки у него теперь нет (fulfillment.ts).
 */
const PRODUCTION_HANDED: EnumStatus[] = [
  EnumStatus.SHIPMENT_CREATED,
  EnumStatus.DONE,
  EnumStatus.READY_FOR_REVIEW,
  EnumStatus.COMPLETED,
];

/**
 * Час на передумать: статус поставили по ошибке и вернули — папка цела.
 */
export const DISK_CLEANUP_GRACE_MS = 60 * 60 * 1000;

export function isHandedToClient(
  category: string | null,
  status: string,
): boolean {
  const handed =
    category === EnumProductCategory.TSHIRT ||
    category === EnumProductCategory.CANVAS
      ? PRODUCTION_HANDED
      : PHOTO_HANDED;
  if (category === EnumProductCategory.CANVAS && status === EnumStatus.PAID)
    return true;
  return handed.includes(status as EnumStatus);
}

export interface CleanupOrder {
  numberOrder: string;
  productCategory: string | null;
  status: string;
  statusChangedAt: Date | null;
  updatedAt: Date;
}

/** Можно ли убирать папку заказа прямо сейчас. */
export function canCleanUp(order: CleanupOrder, now: Date): boolean {
  if (!isHandedToClient(order.productCategory, order.status)) return false;
  const since = order.statusChangedAt ?? order.updatedAt;
  return now.getTime() - since.getTime() >= DISK_CLEANUP_GRACE_MS;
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
