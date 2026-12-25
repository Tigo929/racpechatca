/** Где печатать — словами исполнителя. Одно на все задания в Telegram. */

const PRINT_LOCATION_LABELS: Record<string, string> = {
  FRONT: 'Грудь',
  BACK: 'Спина',
  FRONT_BACK: 'Грудь + спина',
  SLEEVE_LEFT: 'Левый рукав',
  SLEEVE_RIGHT: 'Правый рукав',
  FULL: 'Полная запечатка',
  BY_TZ: 'По ТЗ',
};

/**
 * Место печати для сообщения (HTML). Спину выделяем: обычно печатают на
 * груди, и слово «Спина» посреди строки исполнитель пропускал (25.12.2026).
 */
export function partnerPrintPlace(location: string): string {
  const label = PRINT_LOCATION_LABELS[location];
  if (!label) return location.replace(/[<>&]/g, '');
  if (location === 'BACK') return '🔴 <b>ПРИНТ НА СПИНЕ</b>';
  if (location === 'FRONT_BACK') return '🔴 <b>ГРУДЬ + СПИНА</b>';
  return label;
}
