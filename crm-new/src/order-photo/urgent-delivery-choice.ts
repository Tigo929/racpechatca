import { EnumDeliveryMethod } from 'src/generated/prisma/enums';

/**
 * Как клиент заберёт срочный заказ с сайта.
 *
 * При срочной печати сайт способ получения не спрашивает: заявка приходит
 * самовывозом по умолчанию со строкой «согласовать с клиентом». Вопрос
 * с тремя вариантами задаёт первое сообщение (решение владельца 17.12.2026),
 * а здесь — узнать такой заказ, прочитать цифру и записать выбор в заявку.
 */

/** Строка примечания, пока способ получения не выбран. */
export const URGENT_RECEIVE_UNKNOWN =
  'Получение: согласовать с клиентом (срочный заказ)';

export type DeliveryChoice = 1 | 2 | 3;

/** Что выбрано и что делать дальше — для примечания и уведомления. */
const CHOICES: Record<DeliveryChoice, { label: string; next: string }> = {
  1: {
    label: 'самовывоз',
    next: 'Счёт уйдёт сам. Когда заказ будет готов, отправьте «Готовность».',
  },
  2: {
    label: 'ПВЗ Ozon',
    next: 'Поставьте в заказе доставку Ozon и пункт, затем отправьте «Подтверждение».',
  },
  3: {
    label: 'курьер за счёт клиента (Яндекс Курьер или Достависта)',
    next: 'Отправьте «Подтверждение», а когда заказ будет готов, адрес для курьера.',
  },
};

export function choiceLabel(choice: DeliveryChoice): string {
  return CHOICES[choice].label;
}

export function choiceNextStep(choice: DeliveryChoice): string {
  return CHOICES[choice].next;
}

/**
 * Способ получения ещё не известен: срочная заявка с сайта, где его никто
 * не выбирал — ни клиент, ни менеджер в карточке.
 */
export function urgentDeliveryUnknown(order: {
  isUrgent?: boolean | null;
  deliveryMethod?: string | null;
  note?: string | null;
}): boolean {
  return (
    order.isUrgent === true &&
    order.deliveryMethod === EnumDeliveryMethod.PICKUP &&
    (order.note ?? '').includes(URGENT_RECEIVE_UNKNOWN)
  );
}

/** Слова рядом с цифрой, которые смысла не меняют: «да, 1», «вариант 2». */
const AROUND = new Set([
  'да',
  'ок',
  'вариант',
  'номер',
  'цифра',
  'давайте',
  'все',
  'верно',
  'хорошо',
  'пожалуйста',
  'спасибо',
  'здравствуйте',
  'добрый',
  'день',
]);

/**
 * Выбор из ответа клиента. null — не цифра выбора, а разговор.
 *
 * Правило такое же узкое, как у «да» (client-reply.ts): на «1» сам уходит
 * счёт, поэтому «1 фото лишнее» или «1 или 2?» читает человек.
 */
export function parseDeliveryChoice(text: string): DeliveryChoice | null {
  const raw = (text ?? '').trim();
  if (!raw || raw.length > 40 || raw.includes('?')) return null;
  const words = raw
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const meaning = words.filter((word) => !AROUND.has(word));
  if (meaning.length !== 1) return null;
  if (meaning[0] === 'самовывоз' || meaning[0] === 'самовывозом') return 1;
  return /^[123]$/.test(meaning[0])
    ? (Number(meaning[0]) as DeliveryChoice)
    : null;
}

/** Примечание, где вместо «согласовать» стоит выбор клиента. */
export function noteWithChoice(
  note: string | null | undefined,
  choice: DeliveryChoice,
): string {
  return (note ?? '').replace(
    URGENT_RECEIVE_UNKNOWN,
    `Получение: ${choiceLabel(choice)} — клиент выбрал сам`,
  );
}
