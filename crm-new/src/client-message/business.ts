import { displayOrderNumber } from 'src/order-photo/order-number';

/**
 * Реквизиты бизнеса для сообщений клиенту (подтверждение заказа, готовность).
 *
 * Единый источник правды. Раньше эти данные жили в браузере
 * (frontend/src/config/business.ts) и текст собирался там же: менеджер
 * открывал карточку, копировал и отправлял сам. Автоматическая отправка
 * счёта браузера не открывает, поэтому сборка переехала на сервер, а фронт
 * спрашивает готовый текст — одна цепочка на оба способа отправки.
 */
export const businessConfig = {
  /** Реквизиты для перевода (СБП / ТБанк). */
  payment: {
    phone: '8 916 349 85 15',
    recipient: 'Гулян Тигран Саакович',
    label: 'СБП / ТБанк',
  },
  /** Адрес самовывоза — фото-заказы. */
  pickupAddress: 'Измайловский проезд, 6, корп. 1, подъезд 3',
  /** Адрес самовывоза — футболки (другое здание). */
  tshirtPickupAddress:
    'ул. Верхняя Первомайская, 47, корп. 11, подъезд 2, 3 этаж, кабинет 301',
  /**
   * Холсты печатает подрядчик, и забирают их у него же — в Балашихе, а не
   * в Москве. Свой график: будни 10:00–19:00, выходные закрыто.
   */
  canvasPickup: {
    address: 'Балашиха, улица Поповка, 7',
    hours: 'будни 10:00–19:00, выходные — выходной',
    leadTime: '1–2 дня',
  },
  /**
   * Сколько едет посылка до пункта Ozon. По нашим 45 отправлениям в Москву
   * и область (декабрь 2026): три дня — 32, два — 12, один — 1. «1–2 дня»
   * обещать нельзя: срочному клиенту это важнее всего.
   */
  ozonDeliveryTerm: 'по Москве обычно 2–3 дня',
  /** Срок изготовления по умолчанию, если дедлайн не задан. */
  defaultLeadTime: '3 рабочих дня',
  /**
   * Срок изготовления обычного (не срочного) заказа для сообщения клиенту.
   * День оформления НЕ считается — отсчёт со следующего дня. `days` — сколько
   * дней идёт работа: заказ готов на этот день, а клиенту называем диапазон
   * `days`…`days + 1`, чтобы был запас на день.
   */
  production: {
    days: 3,
  },
} as const;

/**
 * Номер заказа для сообщения клиенту. В Telegram текст в обратных кавычках
 * становится моноширинным, а такой блок копируется одним нажатием — так же
 * удобно, как телефон для перевода. В каналах без разметки (Авито, Ozon, MAX)
 * кавычки показались бы как есть, поэтому там номер остаётся обычным текстом.
 */
export function formatOrderNumberForClient(order: {
  numberOrder: string;
  marketplaceOrderNumber?: string | null;
  communicationPlatform?: string | null;
}): string {
  // Заказ с площадки называем её номером: покупателю с Ozon наш внутренний
  // номер не говорит ничего.
  const number = displayOrderNumber(order);
  return order.communicationPlatform === 'TELEGRAM' ? `\`${number}\`` : number;
}

/**
 * Телефон реквизитов для сообщения клиенту.
 *
 * Правило то же, что у номера заказа: в Telegram обратные кавычки делают
 * текст моноширинным, и такой блок копируется одним нажатием. В каналах
 * без разметки кавычки показались бы как есть, а лишние символы
 * в реквизитах перевода — прямой путь к ошибке при наборе.
 */
export function formatPaymentPhoneForClient(order: {
  communicationPlatform?: string | null;
}): string {
  return order.communicationPlatform === 'TELEGRAM'
    ? `\`${businessConfig.payment.phone}\``
    : businessConfig.payment.phone;
}

const izmailovskySevenPickupAddress = 'Измайловский проезд, 7к2, подъезд 1';
const pervomayskayaPickupAddress =
  'ул. Верхняя Первомайская, 47, корп. 11 — по предварительной записи, день выдачи уточняйте у менеджера';

/**
 * Персональные адреса самовывоза исполнителей.
 *
 * Логин в базе пишут по-разному — «Maxim_Kuzmin», «Максим Кузьмин»,
 * «Самогов», «Tigran», — поэтому сверяем не строкой целиком, а набором
 * частей имени: правило срабатывает, если логин содержит все части.
 * Правила из двух частей стоят выше правил из одной: совпадает первое,
 * и более точное должно получить свой шанс раньше общего.
 */
const executorPickupRules: readonly {
  parts: readonly string[];
  address: string;
}[] = [
  { parts: ['максим', 'кузьмин'], address: izmailovskySevenPickupAddress },
  { parts: ['maxim', 'kuzmin'], address: izmailovskySevenPickupAddress },
  { parts: ['maksim', 'kuzmin'], address: izmailovskySevenPickupAddress },
  { parts: ['гулян', 'тигран'], address: pervomayskayaPickupAddress },
  { parts: ['gulyan', 'tigran'], address: pervomayskayaPickupAddress },
  { parts: ['gulian', 'tigran'], address: pervomayskayaPickupAddress },
  { parts: ['самогов'], address: izmailovskySevenPickupAddress },
  { parts: ['samogov'], address: izmailovskySevenPickupAddress },
  // В базе исполнитель заведён одним словом — «Tigran».
  { parts: ['тигран'], address: pervomayskayaPickupAddress },
  { parts: ['tigran'], address: pervomayskayaPickupAddress },
];

/** Логины целиком (в нормализованном виде) → персональный адрес. */
const executorPickupAddresses: Record<string, string> = {
  максим: izmailovskySevenPickupAddress,
  maxim: izmailovskySevenPickupAddress,
  maksim: izmailovskySevenPickupAddress,
};

/**
 * Логин к сравнимому виду: нижний регистр, а разделители (пробел, `_`, `-`,
 * `.`) — к одному пробелу. Без этого «Maxim_Kuzmin» не совпадал ни с одним
 * правилом и клиент получал общий адрес вместо адреса исполнителя.
 */
function normalizeUsername(username: string): string {
  return username
    .trim()
    .toLowerCase()
    .replace(/[\s_\-.]+/g, ' ')
    .trim();
}

/**
 * Адрес самовывоза для заказа.
 *
 * Возвращает null, когда адрес называть рано: по фотозаказам забирают
 * у исполнителя, а пока он не назначен — неизвестно, у какого именно.
 * Раньше в таком случае подставлялся общий адрес, клиент ехал не туда,
 * и разбираться приходилось уже на месте.
 *
 * Холсты забирают у подрядчика в Балашихе — там адрес известен всегда.
 */
export function resolvePickupAddress(order: {
  productCategory?: string | null;
  executor?: { username: string } | null;
}): string | null {
  if (order.productCategory === 'CANVAS') {
    return businessConfig.canvasPickup.address;
  }
  const executorName = normalizeUsername(order.executor?.username ?? '');
  if (executorName) {
    const matched = executorPickupRules.find((rule) =>
      rule.parts.every((part) => executorName.includes(part)),
    );
    if (matched) {
      return matched.address;
    }
    if (executorPickupAddresses[executorName]) {
      return executorPickupAddresses[executorName];
    }
  }
  if (order.productCategory === 'TSHIRT') {
    return businessConfig.tshirtPickupAddress;
  }
  // Фото без исполнителя: адреса ещё нет, и выдумывать его нельзя.
  return null;
}

/**
 * Адрес самовывоза срочного заказа — один на всех исполнителей (решение
 * владельца 17.12.2026): срочный отдаём с Верхней Первомайской, даже если
 * исполнитель ещё не назначен. У холста и футболки адреса свои.
 */
export function urgentPickupAddress(order: {
  productCategory?: string | null;
}): string {
  if (order.productCategory === 'CANVAS') {
    return businessConfig.canvasPickup.address;
  }
  if (order.productCategory === 'TSHIRT') {
    return businessConfig.tshirtPickupAddress;
  }
  return 'Ул. Верхняя Первомайская, 47, корп. 11';
}
