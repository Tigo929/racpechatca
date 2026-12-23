/**
 * Цвет футболки: одно имя на всю CRM.
 *
 * В позиции цвет хранится строкой, и писали её по-разному: сайт — «Чёрная»,
 * CRM и Ozon — «Чёрный». Заготовки макета называются «Чёрный» и «Белый»,
 * поэтому у заказа с сайта макет открывался без футболки: цвет приходилось
 * выбирать руками, и на белую футболку однажды ушёл лист с чёрной.
 *
 * Поэтому пишем одинаково, а сравниваем по ключу: в старых заказах «Чёрная»
 * осталась.
 */
const COLORS = {
  black: { label: 'Чёрный', feminine: 'чёрная', words: ['черный', 'черная'] },
  white: { label: 'Белый', feminine: 'белая', words: ['белый', 'белая'] },
} as const;

/** Ключ для сравнения: «Чёрная», «черный» и «black» — один цвет. */
export function tshirtColorKey(color: string): string {
  const word = color.trim().toLowerCase().replace(/ё/g, 'е');
  for (const [key, { words }] of Object.entries(COLORS)) {
    if (word === key || (words as readonly string[]).includes(word)) return key;
  }
  return word;
}

const known = (color: string) =>
  (COLORS as Record<string, (typeof COLORS)[keyof typeof COLORS] | undefined>)[
    tshirtColorKey(color)
  ];

/** Как цвет пишется в заказе и на листе. Незнакомый оставляем как есть. */
export function tshirtColorLabel(color: string): string {
  return known(color)?.label ?? color.trim();
}

/** «Футболка чёрная» — для сообщений клиенту. */
export function tshirtName(color: string): string {
  return `Футболка ${known(color)?.feminine ?? color.trim()}`;
}
