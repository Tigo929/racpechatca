import {
  marketplaceLine,
  type MarketplaceLine,
} from 'src/marketplace/ozon/article-lineup';

/**
 * Шаблон принта, который выбирают в карточке заказа.
 *
 * У заказа с площадки дизайн назван в артикуле, но верить ему можно не
 * всегда: карточки объединены в одну группу, и покупатель берёт соседнюю,
 * потому что она дешевле, а принт просит другой (25.12.2026). Поэтому
 * выбранный руками шаблон главнее артикула. Пусто — печатаем по артикулу,
 * а в обычном заказе — принт клиента.
 */
export const TSHIRT_TEMPLATES = [
  'eyes',
  'papa-ru',
  'papa-en',
  'custom',
] as const;
export type TshirtTemplate = (typeof TSHIRT_TEMPLATES)[number];

const LINE: Record<TshirtTemplate, MarketplaceLine> = {
  eyes: 'eyes',
  'papa-ru': 'papa',
  'papa-en': 'papa',
  custom: 'custom',
};

/** Как назвать принт на листе и в задании исполнителю. */
const TITLE: Record<TshirtTemplate, string> = {
  eyes: 'Глаза',
  'papa-ru': 'ПАПА (русскими буквами)',
  'papa-en': 'PAPA (английскими буквами)',
  custom: 'Фото клиента',
};

export interface TemplatedItem {
  marketplaceArticle?: string | null;
  /** В базе это строка: незнакомое значение считаем пустым. */
  template?: string | null;
}

const chosen = (item: TemplatedItem): TshirtTemplate | null =>
  TSHIRT_TEMPLATES.find((t) => t === item.template) ?? null;

/** Какой шаблон назван в артикуле площадки; null — по нему не узнать. */
export function templateByArticle(
  article: string | null | undefined,
): TshirtTemplate | null {
  const line = marketplaceLine(article);
  if (line === 'other') return null;
  if (line !== 'papa') return line;
  return /^[а-яё]/i.test(article?.trim() ?? '') ? 'papa-ru' : 'papa-en';
}

/** Что печатаем на этой футболке. */
export const templateOf = (item: TemplatedItem): TshirtTemplate | null =>
  chosen(item) ?? templateByArticle(item.marketplaceArticle);

/** Название принта, если это один из шаблонов на заказ; иначе null. */
export function templateTitle(item: TemplatedItem): string | null {
  const template = templateOf(item);
  return template ? TITLE[template] : null;
}

export function lineOf(item: TemplatedItem): MarketplaceLine {
  const template = templateOf(item);
  return template ? LINE[template] : 'other';
}

/**
 * Название принта, если печатаем не то, что написано в артикуле. Без этой
 * подписи печатник сверит принт с артикулом и решит, что мы ошиблись.
 */
export function printInsteadOfArticle(item: TemplatedItem): string | null {
  const template = chosen(item);
  return template &&
    item.marketplaceArticle &&
    template !== templateByArticle(item.marketplaceArticle)
    ? TITLE[template]
    : null;
}
