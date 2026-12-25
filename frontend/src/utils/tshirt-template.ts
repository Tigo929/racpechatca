import type { ItemTshirt, TshirtTemplate } from '../types/index';
import {
  SCRIPT_LABEL,
  marketplacePrint,
  printKey,
  printScript,
  type MarketplacePrint,
} from './marketplace-print';

/**
 * Какой принт печатаем: выбранный руками шаблон главнее артикула.
 *
 * Карточки на площадке объединены в одну группу, и покупатель берёт ту, что
 * дешевле, а принт просит другой (25.12.2026). Правило то же, что на сервере
 * (crm-new/src/order-photo/tshirt-template.ts).
 */
export const TSHIRT_TEMPLATES = [
  'eyes',
  'papa-ru',
  'papa-en',
  'custom',
] as const satisfies readonly TshirtTemplate[];

export const TEMPLATE_LABELS: Record<TshirtTemplate, string> = {
  eyes: 'Глаза',
  'papa-ru': 'ПАПА (русскими буквами)',
  'papa-en': 'PAPA (английскими буквами)',
  custom: 'Принт клиента (кастом)',
};

/** Код принта, каким его пишут в артикуле: полоса «Макет» показывает его. */
const SLUGS: Record<TshirtTemplate, string> = {
  eyes: 'eyes',
  'papa-ru': 'ПАПА',
  'papa-en': 'papa',
  custom: 'customer-1',
};

type Templated = Pick<ItemTshirt, 'marketplaceArticle' | 'template'>;

/** Футболка «Папа» с площадки: papa-black-M и ПАПА-black-M. */
export function isPapaArticle(article: string | null | undefined): boolean {
  const print = marketplacePrint(article);
  return print !== null && printKey(print.slug) === 'papa';
}

/**
 * Шаблон, названный в артикуле. null — по артикулу не узнать: его нет, он
 * чужой или буквы в «Папе» вперемешку и язык не виден.
 */
export function templateByArticle(
  article: string | null | undefined,
): TshirtTemplate | null {
  const code = article?.trim() ?? '';
  if (/^eyes-/i.test(code)) return 'eyes';
  if (/^custom/i.test(code)) return 'custom';
  if (!isPapaArticle(code)) return null;
  const script = marketplacePrint(code)?.script;
  return script === 'cyrillic'
    ? 'papa-ru'
    : script === 'latin'
      ? 'papa-en'
      : null;
}

export const templateOf = (item: Templated): TshirtTemplate | null =>
  item.template ?? templateByArticle(item.marketplaceArticle);

/** Код принта для полосы «Макет». */
export function printOf(item: Templated): MarketplacePrint | null {
  if (!item.template) return marketplacePrint(item.marketplaceArticle);
  const slug = SLUGS[item.template];
  const script = printScript(slug);
  return { slug, script, scriptLabel: SCRIPT_LABEL[script] };
}
