/**
 * Сообщения клиенту: подтверждение заказа и готовность.
 *
 * Один конвейер на оба сообщения. Состав заказа, суммы, реквизиты и подпись
 * собираются из одних и тех же блоков; отличается только то, что обязано
 * отличаться: заголовок, блок оплаты, условия выдачи и финальная просьба.
 *
 * ПОЧЕМУ НА СЕРВЕРЕ. Раньше текст собирался в браузере и уходил клиенту
 * руками менеджера. Счёт после ответа «да» отправляется сам, без открытой
 * карточки, — значит собирать текст должен сервер. Фронт теперь спрашивает
 * готовый текст у него же (`GET /order-photo/:id/client-message`), поэтому
 * сообщение, отправленное автоматом, и сообщение, скопированное из карточки,
 * совпадают дословно.
 *
 * ЧТО СЮДА НЕЛЬЗЯ КЛАСТЬ. Это текст, который уходит покупателю в Telegram,
 * Авито и MAX. Значит — никакой разметки, кроме той, что работает
 * в конкретном канале (обратные кавычки только в Telegram), и ни одного
 * служебного слова из CRM. Внутренние предупреждения место имеют
 * в интерфейсе менеджера, а не в сообщении клиенту.
 */

import { missingCourierInfo } from '../order-photo/courier-info';
import { tshirtTitle } from '../order-photo/lead-tshirt-position';
import {
  askedIsFinal,
  computePrepayment,
  halfOf,
} from 'src/order-photo/prepayment';
import {
  businessConfig,
  formatOrderNumberForClient,
  formatPaymentPhoneForClient,
  resolvePickupAddress,
} from './business';

/** Какое из двух сообщений собираем. */
export type ClientMessageKind = 'CONFIRMATION' | 'READY';

/**
 * Что нужно знать о заказе, чтобы собрать сообщение.
 *
 * Структурный тип, а не модель Prisma: так видно, какие поля действительно
 * нужны, и запрос к базе можно сузить до них.
 */
export interface ClientMessageOrder {
  numberOrder: string;
  marketplaceOrderNumber?: string | null;
  communicationPlatform?: string | null;
  productCategory?: string | null;
  status?: string | null;
  deliveryMethod: string;
  /**
   * Посылка Ozon, если её уже оформили. По её номеру клиент получает заказ
   * в пункте и следит за ним в приложении — его и называем (04.12.2026).
   */
  ozonShipment?: {
    postingNumber: string | null;
    status?: string | null;
  } | null;
  /** Пункт Ozon уже выбран (на карте сайта или менеджером). */
  pickupPointId?: string | null;
  pickupPointNumber?: string | null;
  pickupPointAddress?: string | null;
  /** Кому вручать посылку. */
  recipientName?: string | null;
  /** Телефон получателя посылки. */
  recipientPhone?: string | null;
  /** Примечание заявки: с сайта там «Телефон: …». */
  note?: string | null;
  deliveryCost?: number | null;
  /** Км за МКАД у доставки холста. */
  deliveryMkadKm?: number | null;
  discountAmount?: number | null;
  designDevelopmentCost?: number | null;
  urgencyFee?: number | null;
  totalOrder?: number | null;
  prepaidAmount?: number | null;
  /** Предоплата из счёта клиенту и когда он ушёл (prepayment.ts). */
  prepayAsked?: number | null;
  prepayAskedAt?: Date | null;
  invoiceSentAt?: Date | null;
  /** Сколько с клиента возьмёт подрядчик по холстам при получении. */
  contractorCollect?: number | null;
  isUrgent?: boolean | null;
  isFreePrice?: boolean | null;
  createdAt?: Date | string | null;
  executor?: { username: string } | null;
  items?: {
    formatPaper: string;
    typePaper?: string | null;
    quantity?: number | null;
    price?: number | null;
    pricePosition?: number | null;
    isFreePrice?: boolean | null;
  }[];
  tshirtItems?: {
    color: string;
    size: string;
    quantity?: number | null;
    pricePosition?: number | null;
    /** Здесь имя готового принта: его клиент видит в составе заказа. */
    designNote?: string | null;
  }[];
  canvasItems?: {
    formatCanvas: string;
    quantity?: number | null;
    pricePosition?: number | null;
  }[];
}

type PhotoItem = NonNullable<ClientMessageOrder['items']>[number];

const SEPARATOR = '─────────────────';

/** Месяцы в родительном падеже — для «11–12 сентября». */
const RU_MONTHS_GENITIVE = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря',
];

/** Подписи способов доставки — те же, что видит менеджер в панели. */
const DELIVERY_LABELS: Record<string, string> = {
  YANDEX_PVZ: 'Яндекс ПВЗ',
  OZON_PVZ: 'Ozon ПВЗ',
  PICKUP: 'Самовывоз',
  PRODUCTION_MSK: 'Доставка в пределах МКАД',
  OZON_SELLER: 'Ozon Продавец',
  WB_SELLER: 'WB Продавец',
};

/** Размеры футболок так, как их называют покупателю. */
const TSHIRT_SIZE_LABELS: Record<string, string> = {
  XS: 'XS(44)',
  S: 'S(46)',
  M: 'M(48)',
  L: 'L(50)',
  XL: 'XL(52)',
  XXL: 'XXL(54)',
  XXXL: 'XXXL(56)',
};

/**
 * Неразрывный пробел — тот же, что ставит toLocaleString между разрядами.
 * Им же привязан знак валюты: иначе «1 500 ₽» переносится в чате посреди
 * числа. Задаём кодом, а не символом: в редакторе он неотличим от обычного
 * пробела, и потерять его при правке — вопрос времени.
 */
const NBSP = String.fromCharCode(0xa0);

/** Рубли для сообщения клиенту. */
function money(value: number): string {
  return `${Math.round(value).toLocaleString('ru-RU')}${NBSP}₽`;
}

function addDays(base: Date, days: number): Date {
  const d = new Date(base);
  d.setDate(d.getDate() + days);
  return d;
}

function isFreeFormPhotoItem(
  order: ClientMessageOrder,
  item: PhotoItem,
): boolean {
  if (order.isFreePrice || item.isFreePrice) return true;
  return (item.pricePosition ?? 0) !== (item.price ?? 0) * (item.quantity ?? 0);
}

function photoItemLine(order: ClientMessageOrder, item: PhotoItem): string {
  if (isFreeFormPhotoItem(order, item)) {
    return `• ${item.formatPaper} × ${item.quantity} шт — ${money(item.pricePosition ?? 0)}`;
  }
  const type = item.typePaper === 'GLOSS' ? 'Глянец' : 'Матт';
  return `• ${item.formatPaper} (${type}) × ${item.quantity} шт — ${money(item.pricePosition ?? 0)}`;
}

/**
 * Состав заказа — одинаково в обоих сообщениях.
 *
 * Дизайн и срочность идут такими же строками состава: клиент за них платит,
 * и без них «сумма по позициям» не сходится с «итого к оплате».
 */
function compositionLines(order: ClientMessageOrder): string[] {
  const lines: string[] = [];
  for (const item of order.items ?? []) {
    lines.push(photoItemLine(order, item));
  }
  for (const item of order.tshirtItems ?? []) {
    lines.push(
      `• ${tshirtTitle(item)}, р-р ${TSHIRT_SIZE_LABELS[item.size] ?? item.size} × ${item.quantity} шт — ${money(item.pricePosition ?? 0)}`,
    );
  }
  for (const item of order.canvasItems ?? []) {
    lines.push(
      `• Холст ${item.formatCanvas} × ${item.quantity} шт — ${money(item.pricePosition ?? 0)}`,
    );
  }
  const designCost = order.designDevelopmentCost ?? 0;
  if (designCost > 0) {
    lines.push(`• Разработка дизайна — ${money(designCost)}`);
  }
  const urgencyFee = order.urgencyFee ?? 0;
  if (urgencyFee > 0) {
    lines.push(`• Срочное изготовление — ${money(urgencyFee)}`);
  }
  return lines;
}

/** Сумма всего, что перечислено в составе. */
function compositionTotal(order: ClientMessageOrder): number {
  const positions = [
    ...(order.items ?? []),
    ...(order.tshirtItems ?? []),
    ...(order.canvasItems ?? []),
  ].reduce((sum, item) => sum + (item.pricePosition ?? 0), 0);
  return (
    positions + (order.designDevelopmentCost ?? 0) + (order.urgencyFee ?? 0)
  );
}

/** Блок денег: позиции, скидка, доставка, итог. Одинаков в обоих сообщениях. */
function totalsLines(order: ClientMessageOrder): string[] {
  const delivery = order.deliveryCost ?? 0;
  const discount = order.discountAmount ?? 0;
  const deliveryLabel =
    order.deliveryMethod === 'PRODUCTION_MSK' && (order.deliveryMkadKm ?? 0) > 0
      ? `до двери, ${order.deliveryMkadKm} км за МКАД`
      : (DELIVERY_LABELS[order.deliveryMethod] ?? order.deliveryMethod);
  return [
    `💰 Сумма по позициям: ${money(compositionTotal(order))}`,
    // Скидку называем отдельной строкой: иначе клиент видит «итого» меньше
    // суммы позиций и не понимает, откуда разница.
    ...(discount > 0 ? [`🎁 Скидка: −${money(discount)}`] : []),
    ...(delivery > 0
      ? [`🚚 Доставка (${deliveryLabel}): ${money(delivery)}`]
      : []),
    // Оплаченному заказу «к оплате» читается как новый счёт.
    paidInFull(order)
      ? `📦 Итого: ${money(order.totalOrder ?? 0)}`
      : `📦 Итого к оплате: ${money(order.totalOrder ?? 0)}`,
  ];
}

/**
 * Предоплата, которую называем клиенту, и остаток от неё.
 *
 * Ключевое правило: клиенту мы называем ровно то, что пообещали ему
 * в подтверждении заказа. Если менеджер записал фактически внесённую сумму —
 * считаем от неё. Если не записал — от суммы, названной в счёте: допы её не
 * меняют. Счёта ещё не было — половина от нынешней суммы.
 */
export function clientPrepayment(
  order: ClientMessageOrder,
  kind: ClientMessageKind = 'READY',
): {
  prepaid: number;
  balanceDue: number;
  recorded: boolean;
} {
  const asked =
    kind === 'READY' || askedIsFinal(order) ? order.prepayAsked : null;
  return computePrepayment(order.totalOrder ?? 0, order.prepaidAmount, asked);
}

/**
 * Показать менеджеру, что фактическая предоплата не записана.
 *
 * Сообщение клиенту при этом остаётся правильным — в нём стоит ориентир 50%,
 * обещанный при оформлении. Но проверить поступление перед выдачей нужно,
 * и место этой проверки — карточка заказа.
 */
export function prepaymentNeedsAttention(order: ClientMessageOrder): boolean {
  if (order.status === 'PAID' || order.status === 'COMPLETED') return false;
  return order.prepaidAmount === null || order.prepaidAmount === undefined;
}

/**
 * Заказ оплачен целиком: внесённая сумма покрывает итог (или больше —
 * тогда остаток к возврату). Такому клиенту не шлём ни реквизитов, ни
 * просьб о чеке: 05.12.2026 по заказу 20261205-035, оплаченному сразу
 * полностью, сообщение о готовности снова звало доплатить остаток.
 *
 * Только по записанной сумме: ориентир 50% — не оплата.
 */
export function paidInFull(order: ClientMessageOrder): boolean {
  if (order.status === 'PAID' || order.status === 'COMPLETED') return true;
  const { balanceDue, recorded } = clientPrepayment(order);
  return recorded && (order.totalOrder ?? 0) > 0 && balanceDue <= 0;
}

/**
 * Сколько клиент отдаст за холст при получении. Ноль — при получении не
 * платят: остаток переводят нам.
 *
 * Холст с доставкой до двери везёт подрядчик, он же берёт остаток с клиента.
 * Поэтому сумму называем сразу, в подтверждении (просьба владельца
 * 20.12.2026): раньше там стояло «когда пришлём фото доставки — остаток».
 * В сообщении о готовности перевод нам не просим — иначе клиент заплатит
 * дважды или не поймёт, кому платить.
 *
 * contractorCollect — сумма из задания подрядчику. Пусто — задание ещё не
 * отправляли, берём остаток: окно задания подставит его же. Ноль — владелец
 * решил, что подрядчик ничего не берёт. У самовывоза при пустом значении
 * остаются прежние слова: там можно и при получении, и переводом.
 */
function dueOnReceipt(
  order: ClientMessageOrder,
  kind: ClientMessageKind,
): number {
  if (order.productCategory !== 'CANVAS' || paidInFull(order)) return 0;
  const { balanceDue } = clientPrepayment(order, kind);
  const collect = order.contractorCollect ?? null;
  const rest =
    order.deliveryMethod === 'PRODUCTION_MSK' && collect !== 0 ? balanceDue : 0;
  return Math.max(0, kind === 'READY' ? (collect ?? rest) : rest);
}

/** Холст готов, остаток — при получении: переводить нам ничего не нужно. */
function paysContractor(
  order: ClientMessageOrder,
  kind: ClientMessageKind,
): boolean {
  return kind === 'READY' && dueOnReceipt(order, kind) > 0;
}

/** Блок оплаты. Единственное место, где сообщения расходятся по смыслу. */
function paymentLines(
  order: ClientMessageOrder,
  kind: ClientMessageKind,
): string[] {
  const { prepaid, balanceDue, recorded } = clientPrepayment(order, kind);
  const isPickup = order.deliveryMethod === 'PICKUP';

  // Оплачено ровно — одной строкой: «предоплата внесена» рядом с
  // «оплачен полностью» читается как два платежа. Переплату (минус)
  // показываем дальше как есть — там важна сумма к возврату.
  if (paidInFull(order) && balanceDue >= 0) {
    return ['💳 Оплата:', '✅ Заказ оплачен полностью'];
  }

  const onReceipt = dueOnReceipt(order, kind);
  if (paysContractor(order, kind)) {
    return [
      '💳 Оплата:',
      // Иначе «итого 4 040» и «при получении 2 020» читаются как ошибка.
      ...(prepaid > 0 && onReceipt === balanceDue
        ? [`👉 Предоплата: ${money(prepaid)} — внесена`]
        : []),
      `👉 При получении оплатить: ${money(onReceipt)}`,
    ];
  }

  // Как называем первый платёж: записанную сумму — как внесённую, ориентир —
  // как долю. В сообщении о готовности он в любом случае уже внесён.
  const prepaidLine =
    kind === 'READY'
      ? `👉 Предоплата: ${money(prepaid)} — внесена`
      : recorded
        ? `👉 Внесена предоплата: ${money(prepaid)}`
        : prepaid === halfOf(order.totalOrder ?? 0)
          ? `👉 Сейчас — предоплата 50%: ${money(prepaid)}`
          : // После счёта добавили допы: предоплата прежняя, растёт остаток.
            `👉 Предоплата: ${money(prepaid)}`;

  // Остаток. Ноль — заказ закрыт; минус — клиент переплатил (например, убрали
  // позицию после предоплаты), и это возврат, а не «доплата с минусом».
  const restLine =
    balanceDue < 0
      ? `↩️ Переплата к возврату: ${money(Math.abs(balanceDue))}`
      : balanceDue === 0
        ? '✅ Заказ оплачен полностью'
        : kind === 'READY'
          ? `👉 Осталось доплатить: ${money(balanceDue)}`
          : onReceipt > 0
            ? `👉 При получении оплатить: ${money(onReceipt)}`
            : isPickup
              ? `👉 При получении — остаток: ${money(balanceDue)}`
              : `👉 Когда пришлём фото доставки — остаток: ${money(balanceDue)}`;

  return ['💳 Оплата:', prepaidLine, restLine];
}

/** Реквизиты перевода — одинаково в обоих сообщениях. */
function requisiteLines(order: ClientMessageOrder): string[] {
  return [
    `📲 Реквизиты для перевода (${businessConfig.payment.label}):`,
    // Телефон отдельной строкой без отступа: пробелы в начале мешают
    // Telegram распознать номер.
    formatPaymentPhoneForClient(order),
    businessConfig.payment.recipient,
  ];
}

/** Пункт выдачи уже известен — спрашивать его у клиента не нужно. */
function pvzKnown(order: ClientMessageOrder): boolean {
  return Boolean(
    order.pickupPointId?.trim() || order.pickupPointNumber?.trim(),
  );
}

/**
 * Номер заказа Ozon для клиента: у доставки Ozon, когда посылка оформлена и
 * не отменена. Его, а не номер CRM, называют в пункте выдачи (решение
 * владельца 04.12.2026).
 */
export function ozonNumberForClient(order: ClientMessageOrder): string | null {
  if (order.deliveryMethod !== 'OZON_PVZ') return null;
  const s = order.ozonShipment;
  if (!s || s.status === 'CANCELLED' || s.status === 'ERROR') return null;
  return s.postingNumber?.trim() || null;
}

function orderNumberLine(order: ClientMessageOrder): string {
  const ozon = ozonNumberForClient(order);
  if (!ozon) return `📌 Номер заказа: ${formatOrderNumberForClient(order)}`;
  // Telegram: моноширинный блок копируется одним нажатием (как номер CRM).
  const shown =
    order.communicationPlatform === 'TELEGRAM' ? `\`${ozon}\`` : ozon;
  return `📌 Номер заказа Ozon: ${shown}`;
}

/** Телефон получателя уже есть: в карточке или в заявке с сайта. */
function phoneKnown(order: ClientMessageOrder): boolean {
  if (order.recipientPhone?.trim()) return true;
  return /^\s*Телефон\s*:\s*\S/im.test(order.note ?? '');
}

/**
 * Пункт выдачи: спросить или сказать, где следить за посылкой
 * (правила владельца от 30.11.2026).
 *
 * • Подтверждение: спрашиваем пункт и телефон, только если их ещё нет.
 *   Клиент с сайта выбрал пункт на карте и оставил телефон — повторно
 *   не спрашиваем. Ручная заявка — спрашиваем в первый раз.
 * • Счёт на остаток: пункт уже известен с подтверждения, повторять его
 *   клиент не должен. Вместо просьбы — где следить за посылкой Ozon.
 *   Если пункта всё-таки нет (не прислали в первый раз), просьба остаётся:
 *   без неё заявку на отгрузку не создать.
 *
 * «Важно» и пустая строка выделяют строку одинаково во всех каналах —
 * разметка в Авито и MAX показалась бы звёздочками.
 */
function pvzLines(
  order: ClientMessageOrder,
  kind: ClientMessageKind,
): string[] {
  const method = order.deliveryMethod;
  // Холст до двери: адрес и телефон спрашиваем сразу, в подтверждении.
  // В счёте на остаток не повторяем — клиент уже ответил в переписке.
  const courier = kind === 'CONFIRMATION' ? missingCourierInfo(order) : null;
  if (courier) {
    return [
      '',
      `📦 Важно: напишите, пожалуйста, ${courier} — оформим доставку.`,
    ];
  }
  if (method !== 'YANDEX_PVZ' && method !== 'OZON_PVZ') return [];
  const point = method === 'YANDEX_PVZ' ? 'Яндекс ПВЗ' : 'Ozon ПВЗ';
  // Оплаченному заказу про чек не напоминаем — только что сообщить.
  const ask = paidInFull(order)
    ? 'сообщите'
    : 'после оплаты пришлите чек и сообщите';

  // Яндекс — старый способ, пункт у нас не хранится: просим как раньше.
  if (method === 'YANDEX_PVZ') {
    return [
      '',
      `📦 Важно: ${ask} удобный ${point} и номер телефона — оформим заявку на доставку.`,
    ];
  }

  const hasPoint = pvzKnown(order);
  const hasPhone = phoneKnown(order);
  const lines: string[] = [];
  if (!hasPoint || !hasPhone) {
    const what = !hasPoint
      ? hasPhone
        ? `удобный ${point}`
        : `удобный ${point} и номер телефона`
      : 'номер телефона получателя';
    lines.push('', `📦 Важно: ${ask} ${what} — оформим заявку на доставку.`);
  }
  if (kind === 'READY' && hasPoint) {
    lines.push(
      '',
      // Номером заказа посылку не получить: пункт выдаёт только по коду из
      // приложения, и виден он в аккаунте с телефоном получателя.
      '📦 Посылку можно отслеживать в приложении Ozon — в аккаунте с номером телефона, на который оформлена доставка. В пункте её выдадут по коду из этого приложения.',
    );
  }
  return lines;
}

/**
 * Куда и кому везём — в подтверждении, когда пункт Ozon уже известен
 * (просьба владельца 06.12.2026). У постоянного клиента пункт и получатель
 * подставляются с прошлого заказа (delivery-memory.ts) — клиент видит их
 * здесь и может поправить, не диктуя всё заново.
 */
function deliveryLines(
  order: ClientMessageOrder,
  kind: ClientMessageKind,
): string[] {
  if (kind !== 'CONFIRMATION' || order.deliveryMethod !== 'OZON_PVZ') return [];
  if (!pvzKnown(order)) return [];
  const address = order.pickupPointAddress?.trim();
  const number = order.pickupPointNumber?.trim();
  const place = address
    ? number
      ? `${address} (пункт ${number})`
      : address
    : `пункт ${number ?? order.pickupPointId}`;
  const name = order.recipientName?.trim();
  const phone = order.recipientPhone?.trim();
  const who = [name, phone].filter(Boolean).join(', ');
  return [
    '',
    `📍 Доставка в Ozon ПВЗ: ${place}`,
    ...(who ? [`👤 Получатель: ${who}`] : []),
    '✏️ Если адрес или получатель изменились — напишите, поправим.',
  ];
}

/**
 * Срок изготовления — только в подтверждении и только у фото и холстов.
 *
 * День оформления не считается: отсчёт со следующего дня, клиенту называем
 * диапазон в один день запаса. У футболок срока нет — печатает партнёр,
 * и жёсткую дату здесь не обещаем. Срочный заказ тоже без формулы: его срок
 * держит на контроле менеджер.
 */
function productionTermLines(order: ClientMessageOrder): string[] {
  if (order.productCategory === 'TSHIRT') return [];
  if (order.isUrgent) {
    return [
      '',
      '⏱ Срочный заказ — точную дату готовности подтвердит менеджер.',
    ];
  }
  const base = order.createdAt ? new Date(order.createdAt) : new Date();
  if (Number.isNaN(base.getTime())) return [];
  const days = businessConfig.production.days;
  const start = addDays(base, days);
  const end = addDays(base, days + 1);
  const term =
    start.getMonth() === end.getMonth()
      ? `${start.getDate()}–${end.getDate()} ${RU_MONTHS_GENITIVE[start.getMonth()]}`
      : `${start.getDate()} ${RU_MONTHS_GENITIVE[start.getMonth()]} – ${end.getDate()} ${RU_MONTHS_GENITIVE[end.getMonth()]}`;
  return [
    '',
    `⏳ Срок изготовления: ${term} (день оформления не в счёт, отсчёт со следующего дня).`,
  ];
}

/**
 * Условия выдачи.
 *
 * В подтверждении это обещание на будущее: адрес, график, «заберёте после
 * фото готовой работы». В сообщении о готовности половина этих условий уже
 * исполнена, и повторять их — противоречить самому сообщению: остаются адрес
 * и часы работы.
 */
function pickupLines(
  order: ClientMessageOrder,
  kind: ClientMessageKind,
): string[] {
  if (order.deliveryMethod !== 'PICKUP') return [];
  const address = resolvePickupAddress(order);
  const { pickupPoint } = businessConfig;
  // Готовый заказ стоит на стеллаже: рассказываем, как его там найти.
  const [first, ...rest] =
    kind === 'READY' && address === pickupPoint.address
      ? pickupPoint.ready
      : [address];
  const lines = ['', `📍 Самовывоз: ${first}`, ...rest];
  // Холсты забирают у подрядчика: свой график и своё условие выдачи.
  if (order.productCategory === 'CANVAS') {
    lines.push(`🕘 Часы работы: ${businessConfig.canvasPickup.hours}`);
    if (kind === 'CONFIRMATION') {
      lines.push(
        `⏱ Готовность в среднем ${businessConfig.canvasPickup.leadTime}`,
        '📸 Забрать можно после того, как пришлём фото готовой работы',
      );
    }
  }
  return lines;
}

/** Последняя просьба: что клиенту сделать после прочтения. */
function callToActionLines(
  order: ClientMessageOrder,
  kind: ClientMessageKind,
): string[] {
  // Платить больше нечего — и просить не о чем.
  if (paidInFull(order)) return [];
  if (paysContractor(order, kind)) return [];
  if (kind === 'CONFIRMATION') {
    return ['👉 Как только внесёте предоплату, пришлите, пожалуйста, чек.'];
  }
  // При самовывозе платить переводом необязательно — в подтверждении заказа
  // клиенту так и обещали «остаток при получении». Требовать здесь перевод
  // значит противоречить самим себе.
  return [
    order.deliveryMethod === 'PICKUP'
      ? '👉 Остаток можно внести при получении или переводом заранее — тогда пришлите, пожалуйста, чек.'
      : '👉 Пожалуйста, доплатите остаток и пришлите чек — реквизиты выше.',
  ];
}

/** Пустая строка-отбивка перед непустым блоком. */
function withBlankBefore(lines: string[]): string[] {
  return lines.length ? ['', ...lines] : [];
}

/**
 * Собрать сообщение клиенту.
 *
 * Порядок блоков один для обоих сообщений — этим и держится цепочка:
 * заголовок → номер → состав → деньги → оплата → выдача → срок → реквизиты
 * → просьба → подпись.
 */
export function buildClientMessage(
  order: ClientMessageOrder,
  kind: ClientMessageKind,
): string {
  const lines = [
    kind === 'CONFIRMATION'
      ? '✅ Отлично, ваш заказ подтверждён!'
      : '🎉 Ваш заказ готов!',
    orderNumberLine(order),
    '',
    '📋 Состав заказа:',
    ...compositionLines(order),
    '',
    SEPARATOR,
    ...totalsLines(order),
    SEPARATOR,
    ...paymentLines(order, kind),
    ...pickupLines(order, kind),
    ...deliveryLines(order, kind),
    ...(kind === 'CONFIRMATION' ? productionTermLines(order) : []),
    // Реквизиты — только когда есть что платить.
    ...(paidInFull(order) || paysContractor(order, kind)
      ? []
      : ['', ...requisiteLines(order)]),
    ...withBlankBefore(callToActionLines(order, kind)),
    ...pvzLines(order, kind),
    '',
    kind === 'CONFIRMATION'
      ? 'Спасибо за доверие! Приступаем к работе 🙌'
      : 'Спасибо! Ждём вас 🙌',
  ];
  return lines.join('\n');
}
