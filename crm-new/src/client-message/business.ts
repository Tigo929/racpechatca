import { displayOrderNumber } from 'src/order-photo/order-number';

/**
 * Реквизиты бизнеса для сообщений клиенту (подтверждение заказа, готовность).
 *
 * Единый источник правды. Раньше эти данные жили в браузере и текст
 * собирался там же: менеджер открывал карточку, копировал и отправлял сам.
 * Автоматическая отправка счёта браузера не открывает, поэтому сборка
 * переехала на сервер, а фронт спрашивает готовый текст — одна цепочка на
 * оба способа отправки.
 */
export const businessConfig = {
  /** Реквизиты для перевода (СБП / ТБанк). */
  payment: {
    phone: '8 916 349 85 15',
    recipient: 'Гулян Тигран Саакович',
    label: 'СБП / ТБанк',
  },
  /**
   * Наш пункт самовывоза: фото и футболки (слова владельца, 30.12.2026).
   * В подтверждении — адрес до кабинета, а в «Готов» — ещё и как забрать:
   * заказ стоит на стеллаже у кабинета, и до готовности искать его там рано.
   */
  pickupPoint: {
    address:
      'ул. Верхняя Первомайская, 47, корп. 11, 2 подъезд, 3 этаж, 301 кабинет',
    ready: [
      'ул. Верхняя Первомайская, 47, корп. 11',
      '2 подъезд, 3 этаж',
      '📦 Возле 301 кабинета стоит стеллаж, на нём коробка с вашим номером заказа.',
    ],
  },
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

/**
 * Исполнители, которые выдают заказы у себя, а не в нашем пункте.
 *
 * Логин в базе пишут по-разному — «Maxim_Kuzmin», «Максим Кузьмин»,
 * «Самогов», — поэтому сверяем не строкой целиком, а набором частей имени:
 * правило срабатывает, если логин содержит все части.
 */
const izmailovskyExecutors: readonly (readonly string[])[] = [
  ['максим', 'кузьмин'],
  ['maxim', 'kuzmin'],
  ['maksim', 'kuzmin'],
  ['самогов'],
  ['samogov'],
];

/** Они же, если логин — одно имя целиком. */
const izmailovskyLogins: readonly string[] = ['максим', 'maxim', 'maksim'];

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
 * Холсты забирают у подрядчика в Балашихе, фото и футболки — в нашем пункте.
 * Исполнителя не ждём: с ноября 2026 весь самовывоз выдаёт пункт, а клиент
 * спрашивает адрес уже в подтверждении. Свой адрес — только у исполнителей
 * с Измайловского, и то не для срочного: срочный всегда отдаём из пункта
 * (решение владельца 17.12.2026).
 */
export function resolvePickupAddress(order: {
  productCategory?: string | null;
  isUrgent?: boolean | null;
  executor?: { username: string } | null;
}): string {
  if (order.productCategory === 'CANVAS') {
    return businessConfig.canvasPickup.address;
  }
  const executor = normalizeUsername(order.executor?.username ?? '');
  const atIzmailovsky =
    izmailovskyLogins.includes(executor) ||
    izmailovskyExecutors.some((parts) =>
      parts.every((part) => executor.includes(part)),
    );
  return atIzmailovsky && !order.isUrgent
    ? izmailovskySevenPickupAddress
    : businessConfig.pickupPoint.address;
}
