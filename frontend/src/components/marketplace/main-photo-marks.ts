import {
  baseCodeOf, groupByColor, type OzonCatalogProduct, type OzonMainPhotoMark,
} from '../../api/ozonProductCatalog';

/** Один цвет карточки: у скольких размеров главное фото уже заменено. */
export interface PhotoColorState {
  color: string;
  offerIds: string[];
  done: number;
  total: number;
}

const COLOR_LABEL: Record<string, string> = {
  black: 'чёрная', white: 'белая', 'без цвета': 'фото',
};

export const colorLabel = (color: string): string => COLOR_LABEL[color] ?? color;

export function photoStates(items: OzonCatalogProduct[], marks: Set<string>): PhotoColorState[] {
  return groupByColor(items.filter((p) => !p.archived)).map(([color, list]) => ({
    color,
    offerIds: list.map((p) => p.offerId),
    done: list.filter((p) => marks.has(p.offerId)).length,
    total: list.length,
  }));
}

/** Карточка готова, только когда фото заменено у всех цветов и размеров. */
export function photoDone(items: OzonCatalogProduct[], marks: Set<string>): boolean {
  const live = items.filter((p) => !p.archived);
  return live.length > 0 && live.every((p) => marks.has(p.offerId));
}

export function photoProgress(
  products: OzonCatalogProduct[],
  marks: Set<string>,
): { done: number; total: number } {
  const cards = new Map<string, OzonCatalogProduct[]>();
  for (const p of products) {
    if (p.archived) continue;
    const code = baseCodeOf(p.offerId);
    cards.set(code, [...(cards.get(code) ?? []), p]);
  }
  return {
    done: [...cards.values()].filter((items) => photoDone(items, marks)).length,
    total: cards.size,
  };
}

/** Список после щелчка по цвету — для мгновенного отклика экрана. */
export function applyPhotoMarks(
  list: OzonMainPhotoMark[],
  offerIds: string[],
  done: boolean,
  now: Date = new Date(),
): OzonMainPhotoMark[] {
  if (!done) return list.filter((m) => !offerIds.includes(m.offerId));
  const have = new Set(list.map((m) => m.offerId));
  return [
    ...list,
    ...offerIds
      .filter((id) => !have.has(id))
      .map((offerId) => ({ offerId, markedAt: now.toISOString() })),
  ];
}
