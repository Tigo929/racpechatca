import type { Prisma } from 'src/generated/prisma/client';
import {
  EnumDeliveryMethod,
  EnumProductCategory,
  EnumStatus,
} from 'src/generated/prisma/enums';

/**
 * Когда у клиента уместно просить отзыв.
 *
 * Правило одно на три категории и на все каналы (Telegram сам, MAX по
 * команде владельца, напоминание владельцу): просим, только когда ЗНАЕМ,
 * что заказ у человека в руках (23.12.2026, решение владельца).
 *
 * До этого отсчёт шёл от даты «Отправлен». У фотографий это и правда
 * «отдали клиенту», а у футболок и холстов — «передали в производство».
 * Холстам исключение сделали, футболкам забыли, и в декабре десять человек
 * получили «как вам футболка?» раньше самой футболки. Поэтому теперь ни
 * одной категории не верим на слово по статусу — см. clientReceivedAt.
 */

/** Самовывоз: клиент забрал сам — просим отзыв на следующий день. */
export const REVIEW_REMINDER_PICKUP_DELAY_MS = 24 * 60 * 60 * 1000;

/**
 * Пауза после «клиент забрал посылку»: человек сначала посмотрит на вещь, а
 * просьба в ту же минуту выглядит как автомат (просьба владельца 26.11).
 */
export const REVIEW_AFTER_PICKUP_MS = 30 * 60 * 1000;

/**
 * Доставка, за которой мы не следим (холст везёт подрядчик, Яндекс ПВЗ):
 * через столько дней напоминаем ВЛАДЕЛЬЦУ проверить и попросить отзыв.
 * Клиенту в этом случае сами не пишем никогда.
 */
export const REVIEW_UNKNOWN_RECEIPT_MS = 7 * 24 * 60 * 60 * 1000;

/** Старше этого просить уже не о чем — ни клиента, ни владельца. */
export const REVIEW_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export const REVIEW_REMINDER_CATEGORIES: EnumProductCategory[] = [
  EnumProductCategory.PHOTO,
  EnumProductCategory.TSHIRT,
  EnumProductCategory.CANVAS,
];

/** Фото: «Отправлен»/«Выдан клиенту» и закрытый после него «Оплачен». */
const PHOTO_HANDED_STATUSES: EnumStatus[] = [EnumStatus.SENT, EnumStatus.PAID];

/** Их печатает подрядчик, и SENT у них — «в производстве», а не «у клиента». */
const EXTERNAL_CATEGORIES: EnumProductCategory[] = [
  EnumProductCategory.TSHIRT,
  EnumProductCategory.CANVAS,
];

/**
 * Сколько ждём автоматическую отправку, прежде чем позвать человека.
 *
 * Просьбу об отзыве отправляет живой аккаунт (воркер), и обычно это
 * занимает секунды. Но воркер может стоять: перевыпускают сессию, упал
 * контейнер, Telegram ограничил частоту. Если молча ждать его вечно,
 * просьба не уйдёт вообще, и мы даже не узнаем — поэтому через этот срок
 * заказ попадает в обычное напоминание владельцу, и тот пишет руками.
 *
 * Срок больше ночной тишины (isClientQuietTime): забрали вечером, просьба
 * ждёт утра — звать из-за этого владельца среди ночи незачем.
 */
export const REVIEW_AUTOSEND_GRACE_MS = 14 * 60 * 60 * 1000;

/**
 * Ночью клиентам не пишем: просьбы уходили и в четыре утра по Москве.
 * Пункты выдачи работают до 21–22, поэтому вечером держимся до 22.
 */
export function isClientQuietTime(now = new Date()): boolean {
  const hour = (now.getUTCHours() + 3) % 24;
  return hour < 9 || hour >= 22;
}

/** То, по чему понимаем, получил ли клиент заказ. */
export interface ReceiptFacts {
  productCategory: EnumProductCategory;
  status: EnumStatus;
  deliveryMethod: EnumDeliveryMethod;
  sentAt: Date | null;
  /** Когда заказ закрыли («Оплачен»). У футболок и холстов это выдача. */
  closedAt?: Date | null;
  /** Заказ с площадки: о получении говорит только она. */
  isMarketplacePrint?: boolean | null;
  marketplaceDeliveredAt?: Date | null;
  /** Клиент забрал посылку Ozon Доставки (наше отправление). */
  pickedUpAt?: Date | null;
  ozonShipment?: { status: string } | null;
}

/** Отправление отслеживается — о получении говорит служба доставки. */
export function isTrackedDelivery(order: {
  ozonShipment?: { status: string } | null;
}): boolean {
  const s = order.ozonShipment?.status;
  return Boolean(s) && s !== 'CANCELLED' && s !== 'ERROR';
}

function isExternal(category: EnumProductCategory): boolean {
  return EXTERNAL_CATEGORIES.includes(category);
}

/** Заказ отдан из рук: фото — «Отправлен», футболка и холст — закрыт. */
function handedOverAt(order: ReceiptFacts): Date | null {
  if (isExternal(order.productCategory)) {
    return order.status === EnumStatus.PAID ? (order.closedAt ?? null) : null;
  }
  return PHOTO_HANDED_STATUSES.includes(order.status) ? order.sentAt : null;
}

/**
 * Когда клиент получил заказ. null — не знаем, и тогда не просим.
 *
 * • Площадка (Ozon) — когда она сказала, что покупатель забрал посылку.
 * • Наша посылка Ozon — когда Ozon сказал «забрал». Едет, лежит в пункте,
 *   возвращается — всё это «ещё не получил», сколько бы дней ни прошло.
 * • Самовывоз — когда отдали: фото «Выдан клиенту», футболка и холст
 *   «Оплачен» (это последний шаг, он ставится при выдаче).
 * • Остальное (холст везёт подрядчик, Яндекс, посылку ещё не создали) —
 *   не знаем.
 */
export function clientReceivedAt(order: ReceiptFacts): Date | null {
  if (order.isMarketplacePrint) return order.marketplaceDeliveredAt ?? null;
  // Забрал — факт, даже если отправление потом перевели в другой статус.
  if (order.pickedUpAt) return order.pickedUpAt;
  if (isTrackedDelivery(order)) return null;
  if (order.deliveryMethod !== EnumDeliveryMethod.PICKUP) return null;
  return handedOverAt(order);
}

/**
 * С какого момента просьба уместна: получение плюс пауза. По этой же дате
 * считается и ожидание автоматики, и «пора звать человека».
 */
export function reviewDueAt(order: ReceiptFacts): Date | null {
  const received = clientReceivedAt(order);
  if (!received) return null;
  const byCourierService = order.isMarketplacePrint || order.pickedUpAt;
  return new Date(
    received.getTime() +
      (byCourierService
        ? REVIEW_AFTER_PICKUP_MS
        : REVIEW_REMINDER_PICKUP_DELAY_MS),
  );
}

/**
 * Отдали в доставку, за которой не следим: получил ли человек заказ —
 * неизвестно. Возвращает дату, с которой пора попросить владельца
 * проверить. null — либо получение известно, либо напоминать не о чем.
 */
export function receiptCheckDueAt(order: ReceiptFacts): Date | null {
  if (order.isMarketplacePrint || order.pickedUpAt) return null;
  if (isTrackedDelivery(order)) return null;
  if (order.deliveryMethod === EnumDeliveryMethod.PICKUP) return null;
  const handed = handedOverAt(order);
  return handed ? new Date(handed.getTime() + REVIEW_UNKNOWN_RECEIPT_MS) : null;
}

/**
 * Ждём ли мы ещё, что просьба уйдёт клиенту сама.
 *
 * Пока ждём, владельца не трогаем: иначе он отправит просьбу руками, а
 * через минуту её же отправит автоматика — и клиент получит одно и то же
 * сообщение дважды.
 */
export function waitsForAutoReview(
  order: ReceiptFacts & {
    clientTelegram?: string | null;
    communicationPlatform?: string | null;
    urlCommunication?: string | null;
    reviewRequestStatus?: string | null;
  },
  now = new Date(),
): boolean {
  // Telegram — полем или самой ссылкой для связи: так же, как берёт
  // очередь автоотправки (reviewTelegramContact).
  const telegram =
    order.clientTelegram?.trim() ||
    (order.communicationPlatform === 'TELEGRAM' &&
      order.urlCommunication?.trim());
  if (!telegram) return false;
  // Попытка уже была: удачная закрывает вопрос, неудачная — повод позвать
  // человека, а не ждать дальше.
  // Поставлено в очередь владельцем — ждём воркер, второй раз не зовём.
  if (order.reviewRequestStatus === 'queued') return true;
  if (order.reviewRequestStatus) return false;
  const due = reviewDueAt(order);
  if (!due) return false;
  return due.getTime() > now.getTime() - REVIEW_AUTOSEND_GRACE_MS;
}

/**
 * Сколько после «пора просить» автоматика ещё может написать сама.
 *
 * Дальше — только владелец: «как вам фото?» через три недели после
 * получения выглядит как рассылка, а не как забота (29.11.2026 очередь
 * стояла с 12.11, и без этой границы после починки разом ушло бы
 * десятку давних клиентов).
 */
export const REVIEW_AUTOSEND_FRESH_MS = 3 * 24 * 60 * 60 * 1000;

/** Пора просить, и с этого момента прошло не больше REVIEW_AUTOSEND_FRESH_MS. */
export function isFreshForAutoReview(
  order: ReceiptFacts,
  now = new Date(),
): boolean {
  const due = reviewDueAt(order);
  if (!due) return false;
  return due.getTime() >= now.getTime() - REVIEW_AUTOSEND_FRESH_MS;
}

/** Просили ли уже и просим ли вообще такую категорию. */
function isStillToAsk(order: {
  productCategory: EnumProductCategory;
  clientReviewLeft: boolean;
  reviewReminderNotifiedAt: Date | null;
}): boolean {
  return (
    REVIEW_REMINDER_CATEGORIES.includes(order.productCategory) &&
    !order.clientReviewLeft &&
    !order.reviewReminderNotifiedAt
  );
}

/** Клиент получил заказ, пауза прошла — можно просить отзыв. */
export function isReviewReminderEligible(
  order: ReceiptFacts & {
    clientReviewLeft: boolean;
    reviewReminderNotifiedAt: Date | null;
  },
  now = new Date(),
): boolean {
  if (!isStillToAsk(order)) return false;
  const due = reviewDueAt(order);
  return Boolean(due && due <= now);
}

/** Получение неизвестно, но пора спросить владельца, дошёл ли заказ. */
export function isReceiptCheckDue(
  order: ReceiptFacts & {
    clientReviewLeft: boolean;
    reviewReminderNotifiedAt: Date | null;
  },
  now = new Date(),
): boolean {
  if (!isStillToAsk(order)) return false;
  const due = receiptCheckDueAt(order);
  return Boolean(due && due <= now);
}

/**
 * То же правило условием для базы — чтобы в выборку не попадали заказы,
 * просить по которым рано. Раньше их отсеивал только код: двадцать «ещё
 * рано» занимали всю выборку, и до тех, кому пора, очередь не доходила.
 * Окончательно решает код (isReviewReminderEligible), здесь — грубое сито.
 */
export function receivedOrdersWhere(
  now = new Date(),
): Prisma.OrderPhotoWhereInput[] {
  const since = { gte: new Date(now.getTime() - REVIEW_MAX_AGE_MS) };
  return [
    { isMarketplacePrint: true, marketplaceDeliveredAt: since },
    { isMarketplacePrint: false, pickedUpAt: since },
    {
      isMarketplacePrint: false,
      deliveryMethod: EnumDeliveryMethod.PICKUP,
      OR: handedOverWhere(since),
    },
  ];
}

/** Заказы, о получении которых владельцу пора узнать самому. */
export function receiptCheckWhere(
  now = new Date(),
): Prisma.OrderPhotoWhereInput {
  return {
    isMarketplacePrint: false,
    pickedUpAt: null,
    deliveryMethod: { not: EnumDeliveryMethod.PICKUP },
    OR: handedOverWhere({
      gte: new Date(now.getTime() - REVIEW_MAX_AGE_MS),
      lte: new Date(now.getTime() - REVIEW_UNKNOWN_RECEIPT_MS),
    }),
  };
}

function handedOverWhere(
  at: Prisma.DateTimeNullableFilter,
): Prisma.OrderPhotoWhereInput[] {
  return [
    {
      productCategory: EnumProductCategory.PHOTO,
      status: { in: PHOTO_HANDED_STATUSES },
      sentAt: at,
    },
    {
      productCategory: { in: EXTERNAL_CATEGORIES },
      status: EnumStatus.PAID,
      closedAt: at,
    },
  ];
}
