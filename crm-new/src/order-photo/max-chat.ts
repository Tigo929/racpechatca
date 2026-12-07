/**
 * Чаты MAX: что в заказе считается ссылкой на переписку и как её записать.
 *
 * У MAX нет бота для личных чатов, поэтому сообщения клиентам отправляет
 * человек (или ассистент по его команде) из веб-версии web.max.ru, где
 * владелец вошёл в свой аккаунт. Чат там открывается адресом
 * https://web.max.ru/<число>. Заготовка, которую ставит сайт по шаблону
 * партнёра (https://max.ru/<телефон>), чат НЕ открывает — с ней чат ещё
 * надо найти поиском по номеру заказа (05.12.2026).
 */

const WEB_MAX_CHAT_RE = /^https?:\/\/web\.max\.ru\/(-?\d{3,})\/?(?:[?#].*)?$/i;

/** Адрес чата в веб-версии MAX или null, если в заказе что-то другое. */
export function maxChatUrl(value: string | null | undefined): string | null {
  const match = WEB_MAX_CHAT_RE.exec((value ?? '').trim());
  return match ? `https://web.max.ru/${match[1]}` : null;
}

/** Ссылка ведёт в MAX — настоящий чат или заготовка max.ru/<телефон>. */
export function isMaxLink(value: string | null | undefined): boolean {
  return /^https?:\/\/(?:web\.)?max\.ru\//i.test((value ?? '').trim());
}

/** Какие сообщения клиенту MAX собирает очередь. */
export const MAX_MESSAGE_KINDS = [
  'GREETING',
  'CONFIRMATION',
  'READY',
  'SHIPPED',
  'ARRIVAL',
  'REVIEW',
] as const;
export type MaxMessageKind = (typeof MAX_MESSAGE_KINDS)[number];

export function isMaxMessageKind(value: string): value is MaxMessageKind {
  return (MAX_MESSAGE_KINDS as readonly string[]).includes(value);
}

/**
 * Итог по сообщению: отправлено — или чат клиента найти не удалось.
 * Других отказов у ручной отправки нет: блокировок и «flood», как у
 * живого аккаунта Telegram, здесь не бывает.
 */
export const MAX_MARK_STATUSES = ['sent', 'not_found'] as const;
export type MaxMarkStatus = (typeof MAX_MARK_STATUSES)[number];

export function isMaxMarkStatus(value: string): value is MaxMarkStatus {
  return (MAX_MARK_STATUSES as readonly string[]).includes(value);
}

/** Дата по Москве для строки в примечании: «05.12.2026». */
export function moscowDate(at: Date): string {
  return new Intl.DateTimeFormat('ru-RU', {
    timeZone: 'Europe/Moscow',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(at);
}

/**
 * Строка в примечание о привязке чата: по ней видно, когда и вместо чего
 * встала ссылка, если клиент потом скажет «мне не написали».
 */
export function maxLinkNoteLine(previous: string | null, at: Date): string {
  const was = previous?.trim();
  return `🔗 Чат MAX привязан ${moscowDate(at)} по номеру заказа${
    was ? ` (было: ${was})` : ''
  }`;
}
