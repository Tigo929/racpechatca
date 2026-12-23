/**
 * Цвет футболки: одно имя на всю CRM. Зеркало серверного
 * crm-new/src/order-photo/tshirt-color.ts — ответы обязаны совпадать.
 *
 * Сайт писал «Чёрная», а заготовки макета и список цветов — «Чёрный».
 */
const LABELS: Record<string, string> = { black: 'Чёрный', white: 'Белый' };
const KEYS: Record<string, string> = {
  черный: 'black',
  черная: 'black',
  белый: 'white',
  белая: 'white',
};

/** Ключ для сравнения: «Чёрная», «черный» и «black» — один цвет. */
export function tshirtColorKey(color: string): string {
  const word = color.trim().toLowerCase().replace(/ё/g, 'е');
  return KEYS[word] ?? word;
}

/** Как цвет пишется в заказе и на листе. Незнакомый оставляем как есть. */
export function tshirtColorLabel(color: string): string {
  return LABELS[tshirtColorKey(color)] ?? color.trim();
}
