import { moscowStamp } from 'src/order-photo/lead-alert';
import { templateTitle } from 'src/order-photo/tshirt-template';
import { escapeHtml, rub } from 'src/printer-task/contractor-chat-text';
import { parseArticleSize, parseOzonArticle } from './ozon-article';
import type { OzonOrderItem, OzonOrderView } from './ozon-orders.service';

/**
 * О заказе старше двух суток не пишем: это не новость.
 *
 * Без границы первый запуск объявил бы новыми все заказы, которые уже в
 * работе. Двое суток, а не час, — на случай, если CRM или Ozon лежали.
 */
export const NEW_ORDER_MAX_AGE_MS = 48 * 60 * 60 * 1000;

const orderKey = (posting: OzonOrderView): string =>
  posting.orderNumber || posting.postingNumber;

/** Новые заказы из списка отправлений: номер заказа → его отправления. */
export function newOrders(
  postings: readonly OzonOrderView[],
  now: Date,
): Map<string, OzonOrderView[]> {
  const orders = new Map<string, OzonOrderView[]>();
  for (const posting of postings) {
    // Отменённый и уже уехавший заказ делать не нужно — писать не о чем.
    if (posting.group !== 'to_ship' || !posting.createdAt) continue;
    const age = now.getTime() - new Date(posting.createdAt).getTime();
    if (!(age <= NEW_ORDER_MAX_AGE_MS)) continue;
    const key = orderKey(posting);
    orders.set(key, [...(orders.get(key) ?? []), posting]);
  }
  return orders;
}

/**
 * Футболка одной строкой: «Чёрный, L — «Глаза»».
 *
 * Цвет берём только из артикула. Не назван («labrov-nadpis-L») — не
 * угадываем: рядом стоят артикул и название с площадки, по ним видно.
 */
function itemLines(item: OzonOrderItem): string[] {
  const article = parseOzonArticle(item.offerId);
  const size =
    article?.size ?? parseArticleSize(item.offerId.split('-').pop() ?? '');
  const look = [article?.colorLabel, size].filter(Boolean).join(', ');
  const custom = templateTitle({ marketplaceArticle: item.offerId });
  // Название карточки Ozon — длинный список ключевых слов; суть до запятой.
  const title = custom ? `«${custom}»` : item.name.split(',')[0].trim();

  const lines = [
    `<b>${escapeHtml([look, title].filter(Boolean).join(' — '))}</b>${
      item.quantity > 1 ? ` × ${item.quantity} шт.` : ''
    }`,
    `<code>${escapeHtml(item.offerId)}</code>, ${rub(item.price * item.quantity)}`,
  ];
  if (custom) lines.push('Принт на заказ: нужны данные от покупателя');
  return lines;
}

/** Текст сообщения о новом заказе. */
export function newOrderText(
  orderNumber: string,
  postings: readonly OzonOrderView[],
): string {
  const blocks = postings.map((posting) => {
    const lines = posting.items.flatMap(itemLines);
    if (posting.shipmentDate) {
      const until = moscowStamp(new Date(posting.shipmentDate));
      lines.push(`Сдать до <b>${until}</b>`);
    }
    if (posting.warehouse)
      lines.push(`Склад: ${escapeHtml(posting.warehouse)}`);
    return lines.join('\n');
  });
  return [
    `🛍 Новый заказ Ozon <code>${escapeHtml(orderNumber)}</code>`,
    ...blocks,
  ].join('\n\n');
}
