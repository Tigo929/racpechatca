import {
  marketplaceLine,
  MARKETPLACE_LINE_TITLE,
  type MarketplaceLine,
} from 'src/marketplace/ozon/article-lineup';
import { lineOf, type TemplatedItem } from './tshirt-template';

/**
 * Что пишем в Telegram покупателю футболки с площадки (23.12.2026, просьба
 * владельца): «приехала, можно забирать» и, когда забрал, просьба об отзыве
 * на странице именно того товара, который он купил.
 *
 * Только тексты. Кому и когда — marketplace-arrival.service.ts и
 * client-review.service.ts.
 */

/** Позиция отправления — как её сохранила сверка с Ozon. */
export interface MarketplaceProduct {
  offerId: string;
  sku: string | null;
  /** Что напечатали, если шаблон в заказе сменили руками. */
  line?: MarketplaceLine;
}

/** Общий список заказов — когда страницу товара назвать не по чему. */
export const OZON_ORDERS_URL = 'https://www.ozon.ru/my/orderlist';

/**
 * Json из базы → позиции. Непонятное пропускаем, а не падаем.
 *
 * Футболки заказа нужны ради шаблона: купили карточку «Глаза», а попросили
 * «Папу» — человеку пишем про то, что он получил.
 */
export function parseProducts(
  value: unknown,
  items: readonly TemplatedItem[] = [],
): MarketplaceProduct[] {
  if (!Array.isArray(value)) return [];
  const products: MarketplaceProduct[] = [];
  for (const row of value as unknown[]) {
    if (!row || typeof row !== 'object') continue;
    const { offerId, sku } = row as Record<string, unknown>;
    if (typeof offerId !== 'string' || !offerId.trim()) continue;
    const changed = items.find(
      (item) => item.marketplaceArticle === offerId && item.template,
    );
    products.push({
      offerId,
      ...(changed ? { line: lineOf(changed) } : {}),
      // Номер товара идёт в ссылку — берём только цифры.
      sku: typeof sku === 'string' && /^\d+$/.test(sku) ? sku : null,
    });
  }
  return products;
}

/** «футболка с глазами». У «Папы» два принта: кириллицей и латиницей. */
export function productTitle(offerId: string): string {
  const line = marketplaceLine(offerId);
  if (line === 'papa' && !/[а-яё]/i.test(offerId)) return 'футболка «Papa»';
  return MARKETPLACE_LINE_TITLE[line];
}

/** Как назвать человеку то, что ему напечатали. */
const printedTitle = ({ offerId, line }: MarketplaceProduct): string =>
  line ? MARKETPLACE_LINE_TITLE[line] : productTitle(offerId);

export function productUrl(sku: string): string {
  return `https://www.ozon.ru/product/${sku}/`;
}

/**
 * Одна ссылка на карточку. Размеры и цвета — варианты одной карточки, и
 * отзыв у них общий: трём «Глазам» разных размеров нужна одна ссылка.
 */
function reviewLinks(
  products: MarketplaceProduct[],
): { title: string; url: string }[] {
  const byCard = new Map<string, { title: string; url: string }>();
  for (const { offerId, sku } of products) {
    if (!sku) continue;
    const title = productTitle(offerId);
    // Неизвестная линейка — каждый товар сам по себе.
    const card = marketplaceLine(offerId) === 'other' ? sku : title;
    if (!byCard.has(card)) byCard.set(card, { title, url: productUrl(sku) });
  }
  return [...byCard.values()];
}

/**
 * Просьба об отзыве на странице товара.
 *
 * Подарок назван отдельно и без условия: Ozon запрещает вознаграждать за
 * отзывы, и «за хороший отзыв — подарок» в сообщении было бы письменным
 * доказательством против магазина. Поэтому подарок просто от нас, всем,
 * кто забрал заказ, — и только после просьбы.
 */
export function buildMarketplaceReviewText(
  products: MarketplaceProduct[],
): string {
  const links = reviewLinks(products);
  const what =
    products.length > 1
      ? 'футболки'
      : products[0]
        ? printedTitle(products[0])
        : 'футболка';
  const where =
    links.length > 1
      ? links.map((l) => `• ${l.title} — ${l.url}`)
      : [links[0]?.url ?? OZON_ORDERS_URL];
  return [
    'Здравствуйте! 😊',
    '',
    `Спасибо за заказ на Ozon! Как вам ${what} — всё понравилось?`,
    '',
    'Если что-то не так, напишите нам сюда, пожалуйста: разберёмся и исправим.',
    '',
    'А если всё хорошо — можно попросить вас оставить отзыв на странице товара? Он очень помогает нам развиваться, а другим покупателям — определиться с выбором.',
    '',
    ...where,
    '',
    'И ещё у нас для вас подарок: захотите напечатать фотографии — доставим их бесплатно 🎁 Просто напишите сюда.',
    '',
    'Спасибо, что выбрали нас!',
  ].join('\n');
}

/**
 * «Посылка в пункте». Как получить — код из приложения: по номеру заказа
 * или телефону в пунктах Ozon не выдают (разбор 20.12.2026).
 */
export function buildMarketplaceArrivalText(
  parcels: { orderNumber: string; products: MarketplaceProduct[] }[],
): string {
  const many = parcels.length > 1;
  const list = parcels.map(({ orderNumber, products }) => {
    const titles = [...new Set(products.map(printedTitle))];
    const what = titles.length ? titles.join(', ') : 'футболка';
    // В обратных кавычках: greeter шлёт с разметкой Telegram, номер
    // становится моноширинным и копируется одним нажатием.
    return `👕 ${what[0].toUpperCase()}${what.slice(1)} — заказ \`${orderNumber}\``;
  });
  return [
    many
      ? '📦 Ваши заказы с Ozon приехали в пункт выдачи — можно забирать!'
      : '📦 Ваш заказ с Ozon приехал в пункт выдачи — можно забирать!',
    '',
    ...list,
    '',
    'Адрес пункта и код для получения — в приложении Ozon, в разделе «Заказы».',
    '',
    'Если с футболкой что-то будет не так, напишите нам сюда — разберёмся.',
  ].join('\n');
}
