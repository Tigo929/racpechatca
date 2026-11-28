/**
 * Код обращения из мессенджера.
 *
 * Человек нажал на сайте «Написать в Telegram/MAX» — сайт придумал короткий
 * код и прислал CRM, откуда этот человек пришёл (метка клика Директа, UTM,
 * ClientID Метрики). Код попадает в первое сообщение клиента. Менеджер,
 * заводя заказ из переписки, вписывает код в карточку — и заказ получает
 * ту же атрибуцию, что заявка с формы. Иначе такие заказы для рекламы
 * невидимы.
 *
 * Алфавит — только знаки, которые одинаково выглядят в латинице и
 * кириллице, плюс цифры без 0/1: менеджер перепечатывает код руками и
 * может набрать «К» вместо «K» или перепутать «O» с нулём.
 */

export const SITE_CODE_ALPHABET = '23456789ABCEHKMPTX';
export const SITE_CODE_LENGTH = 5;
const CODE_RE = new RegExp(`^[${SITE_CODE_ALPHABET}]{${SITE_CODE_LENGTH}}$`);

/** Кириллица, похожая на латиницу алфавита, → латиница. */
const LOOKALIKE: Record<string, string> = {
  А: 'A',
  В: 'B',
  С: 'C',
  Е: 'E',
  Н: 'H',
  К: 'K',
  М: 'M',
  Р: 'P',
  Т: 'T',
  Х: 'X',
};

export function isSiteCode(value: string): boolean {
  return CODE_RE.test(value);
}

/**
 * Достаёт код из того, что вставил менеджер: «K7Q2M», «код: к7м2н»,
 * или целиком первое сообщение клиента. null — кода нет.
 */
export function parseSiteCode(input: string | null | undefined): string | null {
  if (!input) return null;
  const upper = input
    .toUpperCase()
    .replace(/[А-ЯЁ]/g, (ch) => LOOKALIKE[ch] ?? ch);
  const tokens = upper.match(/[0-9A-Z]+/g) ?? [];
  // Код стоит в конце сообщения («Код: K7M2H»), поэтому ищем с конца.
  for (let i = tokens.length - 1; i >= 0; i--) {
    if (isSiteCode(tokens[i])) return tokens[i];
  }
  return null;
}

/** Поля атрибуции, которые код переносит в заказ. */
export const ATTRIBUTION_FIELDS = [
  'yandexClientId',
  'yclid',
  'utmSource',
  'utmMedium',
  'utmCampaign',
  'utmContent',
  'utmTerm',
  'conversionPageUrl',
  'firstTouchUrl',
] as const;

export type AttributionField = (typeof ATTRIBUTION_FIELDS)[number];
export type Attribution = Record<AttributionField, string | null>;

/**
 * Что дописать в заказ: только пустые поля. То, что заказ уже знает о
 * своём источнике (например, заявка с формы), код не перетирает.
 */
export function attributionPatch(
  order: Partial<Attribution>,
  intent: Partial<Attribution>,
): Partial<Attribution> {
  const patch: Partial<Attribution> = {};
  for (const f of ATTRIBUTION_FIELDS) {
    const has = (order[f] ?? '').trim();
    const add = (intent[f] ?? '').trim();
    if (!has && add) patch[f] = add;
  }
  return patch;
}
