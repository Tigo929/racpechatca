/**
 * Разбор кода маркировки «Честный знак» (Data Matrix, формат GS1).
 *
 * Код на футболке (лёгкая промышленность) выглядит так:
 *   01<GTIN 14 цифр>21<серийный номер 13 символов><GS>91<4 символа><GS>92<крипто-хвост>
 *
 * <GS> — невидимый разделитель (символ 29). Сканеры передают его по-разному:
 * как сам символ, как «\x1d», «<GS>», «^]», «~1» или вовсе теряют. Мы приводим
 * всё к символу 29 и умеем разобрать код даже без разделителей — по длинам
 * полей, известным для лёгкой промышленности.
 *
 * CIS (идентификатор экземпляра) = 01 + GTIN + 21 + серийный номер. Это
 * «паспорт» одной футболки: по нему код ищут в системе и в журнале.
 */

export const GS = '\u001d';

/** Длина серийного номера (AI 21) в лёгкой промышленности. */
const LP_SERIAL_LENGTH = 13;

export interface ParsedCode {
  /** Код целиком, с разделителями GS — так его передают в Ozon и ЧЗ. */
  full: string;
  /** Идентификатор экземпляра без крипто-хвоста: 01+GTIN+21+серийный. */
  cis: string;
  gtin: string;
  serial: string;
  /** Ключ проверки (AI 91), если есть. */
  verificationKey?: string;
  /** Крипто-хвост (AI 92), если есть. */
  cryptoTail?: string;
}

export type ParseError =
  | 'EMPTY'
  | 'NOT_GS1' // не начинается с 01 — это не код ЧЗ (например, штрихкод Ozon или EAN)
  | 'BAD_GTIN'
  | 'NO_SERIAL';

export type ParseResult = { ok: true; code: ParsedCode } | { ok: false; error: ParseError };

/** Привести строку со сканера к виду с настоящими символами GS. */
export function normalizeScan(raw: string): string {
  return raw
    .replace(/\r|\n/g, '')
    .replace(/<GS>|\\x1d|\\u001d|\^\]|~1|\[GS\]/gi, GS)
    .replace(/^\]d2|^\]C1|^\]Q3/, '') // префиксы-идентификаторы символики у некоторых сканеров
    .trim();
}

/** Проверка контрольной цифры GTIN (GS1, mod 10). */
export function isValidGtin(gtin: string): boolean {
  if (!/^\d{14}$/.test(gtin)) return false;
  const digits = gtin.split('').map(Number);
  const check = digits.pop()!;
  const sum = digits
    .reverse()
    .reduce((acc, d, i) => acc + d * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

/** GTIN к 14 знакам (Нацкаталог часто отдаёт 13). */
export function toGtin14(gtin: string | number): string {
  return String(gtin).replace(/\D/g, '').padStart(14, '0');
}

export function parseCode(raw: string): ParseResult {
  const s = normalizeScan(raw ?? '');
  if (!s) return { ok: false, error: 'EMPTY' };
  if (!s.startsWith('01')) return { ok: false, error: 'NOT_GS1' };

  const gtin = s.slice(2, 16);
  if (!isValidGtin(gtin)) return { ok: false, error: 'BAD_GTIN' };
  if (s.slice(16, 18) !== '21') return { ok: false, error: 'NO_SERIAL' };

  const rest = s.slice(18);
  let serial: string;
  let tail: string;
  const gsIdx = rest.indexOf(GS);
  if (gsIdx >= 0) {
    serial = rest.slice(0, gsIdx);
    tail = rest.slice(gsIdx + 1);
  } else {
    // Сканер потерял разделители: режем по длине поля лёгкой промышленности.
    serial = rest.slice(0, LP_SERIAL_LENGTH);
    tail = rest.slice(LP_SERIAL_LENGTH);
  }
  if (!serial) return { ok: false, error: 'NO_SERIAL' };

  let verificationKey: string | undefined;
  let cryptoTail: string | undefined;
  for (const part of tail.split(GS).filter(Boolean)) {
    if (part.startsWith('91') && !verificationKey) {
      // Без разделителя 91 и 92 слеплены: 91XXXX92....
      verificationKey = part.slice(2, 6);
      const after = part.slice(6);
      if (after.startsWith('92')) cryptoTail = after.slice(2);
    } else if (part.startsWith('92')) {
      cryptoTail = part.slice(2);
    }
  }

  const cis = `01${gtin}21${serial}`;
  const full =
    cis +
    (verificationKey ? `${GS}91${verificationKey}` : '') +
    (cryptoTail ? `${GS}92${cryptoTail}` : '');

  return { ok: true, code: { full, cis, gtin, serial, verificationKey, cryptoTail } };
}
