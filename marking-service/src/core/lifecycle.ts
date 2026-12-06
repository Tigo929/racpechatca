/**
 * Жизнь одного кода маркировки в сервисе.
 *
 *   ORDERED     — заказан в СУЗ под GTIN (этап 2)
 *   PRINTED     — этикетка напечатана (этап 2)
 *   SCANNED     — код отсканирован с футболки и сверен с позицией заказа
 *   INTRODUCED  — введён в оборот в ЧЗ (этап 3)
 *   ATTACHED    — передан в отправление маркетплейса и принят им
 *   SHIPPED     — отправление отгружено
 *   WITHDRAWN   — выведен из оборота («дистанционная продажа», этап 3)
 *   RETURNED    — возврат в оборот после возврата покупателя (этап 3)
 *   SPOILED     — испорчен / списан
 *
 * Переходы проверяются здесь, чтобы ни один модуль не мог, например,
 * «отгрузить» код, который не был сверен со сканером.
 */
export const CODE_STATUSES = [
  'ORDERED',
  'PRINTED',
  'SCANNED',
  'INTRODUCED',
  'ATTACHED',
  'SHIPPED',
  'WITHDRAWN',
  'RETURNED',
  'SPOILED',
] as const;

export type CodeStatus = (typeof CODE_STATUSES)[number];

const NEXT: Record<CodeStatus, CodeStatus[]> = {
  ORDERED: ['PRINTED', 'SCANNED', 'SPOILED'],
  PRINTED: ['SCANNED', 'SPOILED'],
  SCANNED: ['INTRODUCED', 'ATTACHED', 'SPOILED'],
  INTRODUCED: ['ATTACHED', 'SPOILED'],
  ATTACHED: ['SHIPPED', 'SCANNED', 'SPOILED'],
  SHIPPED: ['WITHDRAWN', 'RETURNED'],
  WITHDRAWN: ['RETURNED'],
  RETURNED: ['SCANNED', 'SPOILED'],
  SPOILED: [],
};

export function canMove(from: CodeStatus, to: CodeStatus): boolean {
  return NEXT[from].includes(to);
}
