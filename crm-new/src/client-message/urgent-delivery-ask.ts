/**
 * «Уточнить доставку» — вопрос клиенту со срочным заказом.
 *
 * На сайте при срочной печати способ получения не выбирают: заявка приходит
 * самовывозом по умолчанию, и менеджер каждый раз спрашивал словами. Теперь
 * текст берётся кнопкой в карточке, как подтверждение (просьба владельца
 * 17.12.2026). Отвечать просим цифрой: так ответ однозначен.
 *
 * Три способа назвал владелец: самовывоз с Верхней Первомайской, ПВЗ Ozon
 * с отгрузкой в день готовности и курьер за счёт клиента.
 */

import { leadDeliveryCost } from '../order-photo/free-delivery';
import {
  businessConfig,
  formatOrderNumberForClient,
  resolvePickupAddress,
} from './business';
import type { ClientMessageOrder } from './client-message';

/** Что нужно знать о заказе, чтобы назвать варианты. */
export type UrgentDeliveryOrder = Pick<
  ClientMessageOrder,
  'productCategory' | 'recipientPhone' | 'note' | 'pickupPointAddress'
> & {
  items?: { pricePosition?: number | null }[];
  tshirtItems?: { pricePosition?: number | null }[];
};

/** Телефон получателя уже есть: в карточке или в заявке с сайта. */
function hasPhone(order: UrgentDeliveryOrder): boolean {
  if (order.recipientPhone?.trim()) return true;
  return /^\s*Телефон\s*:\s*\S/im.test(order.note ?? '');
}

/**
 * Сколько возьмём с клиента за ПВЗ Ozon.
 *
 * Фото — по правилу сайта: от порога доставка в подарок, срочность в порог
 * не входит. У футболок порога нет.
 */
function ozonPrice(order: UrgentDeliveryOrder, price: number): number {
  const positions = [
    ...(order.items ?? []),
    ...(order.tshirtItems ?? []),
  ].reduce((sum, item) => sum + (item.pricePosition ?? 0), 0);
  return leadDeliveryCost({
    yandexPvz: true,
    positionsTotal: positions,
    price,
    productCategory: order.productCategory,
  });
}

/**
 * Три варианта — одни и те же в кнопке «Уточнить доставку» и в первом
 * сообщении клиенту: две копии разошлись бы при первой правке.
 */
export function urgentDeliveryOptions(
  order: UrgentDeliveryOrder,
  ozonPvzPrice: number,
): string {
  const price = ozonPrice(order, ozonPvzPrice);
  const point = order.pickupPointAddress?.trim();
  const askPoint = point
    ? `Отправим в ваш пункт: ${point}. Если нужен другой, напишите его адрес.`
    : hasPhone(order)
      ? 'Напишите адрес удобного пункта.'
      : 'Напишите адрес удобного пункта и номер телефона, на который у вас аккаунт Ozon.';

  return [
    '1️⃣ Самовывоз — бесплатно',
    `${resolvePickupAddress({ ...order, isUrgent: true })}. Забрать можно, как только заказ будет готов: мы напишем.`,
    '',
    `2️⃣ Пункт выдачи Ozon — ${price > 0 ? `${price} ₽` : 'бесплатно'}`,
    `Отправим в день готовности, доставка ${businessConfig.ozonDeliveryTerm}. ${askPoint}`,
    '',
    '3️⃣ Курьер — самый быстрый вариант',
    'Яндекс Курьер или Достависта, оплата за ваш счёт по тарифу службы. Когда заказ будет готов, пришлём адрес, откуда его забрать.',
  ].join('\n');
}

/** Текст кнопки «Уточнить доставку» в карточке заказа. */
export function buildUrgentDeliveryAsk(
  order: ClientMessageOrder,
  ozonPvzPrice: number,
): string {
  return [
    `⚡ Ваш заказ ${formatOrderNumberForClient(order)} срочный. Подскажите, как вам удобнее его получить? Ответьте, пожалуйста, цифрой:`,
    '',
    urgentDeliveryOptions(order, ozonPvzPrice),
  ].join('\n');
}
