/**
 * Проверка скана: можно ли этот код положить в эту позицию отправления.
 *
 * Главная защита от «чужого кода». Отказ, если:
 *  - отсканирован не код ЧЗ (штрихкод Ozon, EAN, мусор);
 *  - GTIN кода не тот, что у карточки товара этой позиции;
 *  - у артикула нет GTIN в справочнике (карточку не создали/не подписали);
 *  - этот код уже привязан к другому отправлению или позиции;
 *  - код уже отгружен, выведен из оборота или списан.
 *
 * Функция чистая: на вход — факты, на выход — решение и причина простыми словами.
 */
import { parseCode, type ParsedCode, type ParseError } from './datamatrix.js';
import type { CatalogEntry, CodeRecord } from './store.js';

export type VerifyError =
  | ParseError
  | 'NO_GTIN_FOR_OFFER'
  | 'WRONG_GTIN'
  | 'USED_ELSEWHERE'
  | 'ALREADY_FINISHED'
  | 'NOT_RESERVED_CODE';

export interface VerifyInput {
  raw: string;
  shipmentId: string;
  itemIndex: number;
  offerId: string;
  /** Запись справочника для артикула позиции (null — не нашли). */
  expected: CatalogEntry | null;
  /** Что журнал уже знает об этом коде (null — код новый). */
  known: CodeRecord | null;
  /** Код, заказанный и напечатанный именно для этой позиции (этап 2). Тогда подходит только он. */
  reserved?: CodeRecord | null;
}

export type VerifyResult =
  | { ok: true; code: ParsedCode; message: string }
  | { ok: false; error: VerifyError; message: string; code?: ParsedCode };

const PARSE_MESSAGES: Record<ParseError, string> = {
  EMPTY: 'Пустой скан. Отсканируйте квадратный код Честного знака.',
  NOT_GS1: 'Это не код Честного знака (возможно, штрихкод Ozon или EAN). Сканируйте квадратный Data Matrix.',
  BAD_GTIN: 'Код прочитан с ошибкой (неверный GTIN). Отсканируйте ещё раз.',
  NO_SERIAL: 'Код прочитан не полностью. Отсканируйте ещё раз.',
};

const FINISHED = new Set(['SHIPPED', 'WITHDRAWN', 'SPOILED']);

export function verifyScan(input: VerifyInput): VerifyResult {
  const parsed = parseCode(input.raw);
  if (!parsed.ok) return { ok: false, error: parsed.error, message: PARSE_MESSAGES[parsed.error] };
  const code = parsed.code;

  if (!input.expected) {
    return {
      ok: false,
      error: 'NO_GTIN_FOR_OFFER',
      code,
      message: `У артикула ${input.offerId} нет GTIN в справочнике. Карточку в Нацкаталоге не создали или не подписали — товар отгружать нельзя.`,
    };
  }

  if (code.gtin !== input.expected.gtin) {
    return {
      ok: false,
      error: 'WRONG_GTIN',
      code,
      message: `ЧУЖОЙ КОД. На футболке GTIN ${code.gtin}, а для ${input.offerId} нужен ${input.expected.gtin}. Не клейте эту наклейку на этот заказ.`,
    };
  }

  // Для позиции уже напечатан свой код — принимаем только его.
  const r = input.reserved;
  if (r && r.cis !== code.cis) {
    return {
      ok: false,
      error: 'NOT_RESERVED_CODE',
      code,
      message: `Не та наклейка. Для этой футболки напечатан код …${r.cis.slice(-6)}, а отсканирован …${code.cis.slice(-6)}.`,
    };
  }

  const k = input.known;
  if (k) {
    if (FINISHED.has(k.status)) {
      return {
        ok: false,
        error: 'ALREADY_FINISHED',
        code,
        message: `Этот код уже использован (статус ${k.status}). Один код — одна футболка.`,
      };
    }
    const sameSlot = k.shipmentId === input.shipmentId && k.itemIndex === input.itemIndex;
    if (k.shipmentId && !sameSlot) {
      return {
        ok: false,
        error: 'USED_ELSEWHERE',
        code,
        message: `Этот код уже привязан к отправлению ${k.shipmentId}. Один код — одна футболка.`,
      };
    }
  }

  return { ok: true, code, message: `Код подходит: ${input.offerId}, GTIN ${code.gtin}.` };
}
