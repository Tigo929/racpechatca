import {
  HEADER_FILL,
  HEADER_OUTLINE,
  HEADER_OUTLINE_WIDTH,
  HEART,
  ICONS,
} from './eyes-art';
import {
  clampSize,
  SHEET,
  TEXT_KEYS,
  type EyesState,
  type EyesText,
  type EyesWeight,
  type TextKey,
} from './eyes-state';

/** Границы нарисованного: x1/x2 по горизонтали, y1 — верх, y2 — низ. */
export interface Ink {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Умеет измерить строку и отдать её кривыми. Настоящий — в eyes-fonts.ts. */
export interface TextShaper {
  /** Границы строки при размере шрифта 1, буквы стоят на нуле. */
  measure(line: string, weight: EyesWeight, tracking: number): Ink;
  /** Кривые строки: начало в x, линия букв в y. */
  outline(
    line: string,
    text: Pick<EyesText, 'weight' | 'tracking' | 'size' | 'stretch'>,
    x: number,
    y: number,
  ): string;
  /** Символы, которых в шрифте нет: они напечатались бы пустым квадратом. */
  missing(text: string, weight: EyesWeight): string[];
}

export interface PlacedText {
  key: TextKey;
  d: string;
  box: Box;
  size: number;
  stretch: number;
  x: number;
  y: number;
}

export interface EyesShape {
  id: string;
  d: string;
  /** Толщина контура. Нет — фигура залита. */
  stroke?: number;
}

export interface EyesScene {
  shapes: EyesShape[];
  texts: Partial<Record<TextKey, PlacedText>>;
  heart: Box;
  warnings: string[];
}

/** Правый край шапки и фото — по нему стоят имя и дата. */
const RIGHT = 813.5;
const CENTER = 407.6;
const FULL_WIDTH = 811.8;

/** Высота заглавной буквы PF Adamant в долях размера. */
const CAP = 0.72;
const LINE_HEIGHT = 1;

/**
 * Насколько можно сжать фразу по ширине, прежде чем уменьшать буквы.
 * 64 % — ровно столько владелец ставил руками на длинной фразе.
 */
const PHRASE_MIN_STRETCH = 0.64;
const NAME_MIN_STRETCH = 0.8;

const PHRASE = { size: 61.5, middle: 543, height: 65 };
const NAME = { size: 95.2, top: 583.5, bottom: 649.5, bottomWithTail: 656 };
const DATE = { size: 52, top: 659, baseline: 698.3, bottom: 701.2 };

const ICONS_BOX: Box = { x: 1.7, y: 583.6, w: 281, h: 118.4 };
const HEART_BOX: Box = { x: 480.5, y: 598.5, w: 49.5, h: 47.4 };
const HEART_GAP = 20.5;
/** Середина сердца чуть ниже середины заглавных букв имени. */
const HEART_DROP = 5.4;
/** Дальше имени расти некуда: слева значки и сердце. */
const NAME_MAX_WIDTH =
  RIGHT - (ICONS_BOX.x + ICONS_BOX.w + 14 + HEART_BOX.w + HEART_GAP);

export function linesOf(key: TextKey, text: string): string[] {
  const clean = text.replace(/\r/g, '').trim();
  if (!clean) return [];
  if (key !== 'phrase') return [clean.replace(/\s+/g, ' ')];
  return clean.split('\n').map((line) => line.trim());
}

interface Fit {
  size: number;
  stretch: number;
  x: number;
  y: number;
}

/** Сжать по ширине, а когда сжимать уже некуда — уменьшить. */
function squeeze(
  width: number,
  size: number,
  max: number,
  minStretch: number,
): { size: number; stretch: number } {
  const natural = width * size;
  if (natural <= max) return { size, stretch: 1 };
  const stretch = max / natural;
  if (stretch >= minStretch) return { size, stretch };
  return { size: max / (width * minStretch), stretch: minStretch };
}

function fitPhrase(inks: Ink[]): Fit {
  const width = Math.max(...inks.map((ink) => ink.x2 - ink.x1));
  const gaps = (inks.length - 1) * LINE_HEIGHT;
  const top = inks.length > 1 ? PHRASE.height / (gaps + CAP) : PHRASE.size;
  const fit = squeeze(
    width,
    Math.min(PHRASE.size, top),
    FULL_WIDTH,
    PHRASE_MIN_STRETCH,
  );
  return {
    ...fit,
    x: CENTER,
    y: PHRASE.middle + (CAP - gaps) * 0.5 * fit.size,
  };
}

function fitName(ink: Ink, hasDate: boolean): Fit {
  const tail = ink.y2 > 0.05;
  const bottom = !hasDate
    ? SHEET.height
    : tail
      ? NAME.bottomWithTail
      : NAME.bottom;
  const byHeight = (bottom - NAME.top) / (ink.y2 - ink.y1);
  const fit = squeeze(
    ink.x2 - ink.x1,
    Math.min(NAME.size, byHeight),
    NAME_MAX_WIDTH,
    NAME_MIN_STRETCH,
  );
  /*
   * С датой имя стоит на своей линии, без даты — по середине освободившегося
   * места, как владелец и ставит его руками.
   */
  const y = hasDate
    ? Math.min(NAME.bottom, bottom - ink.y2 * fit.size)
    : (NAME.top + SHEET.height) / 2 - ((ink.y1 + ink.y2) / 2) * fit.size;
  return { ...fit, x: RIGHT, y };
}

function fitDate(ink: Ink, nameWidth: number | null): Fit {
  // «14 февраля»: хвостики букв не должны свеситься за край макета.
  const byHeight = (DATE.bottom - DATE.top) / (ink.y2 - ink.y1);
  const top = Math.min(DATE.size, byHeight);
  const fit = squeeze(
    ink.x2 - ink.x1,
    top,
    NAME_MAX_WIDTH + HEART_BOX.w + HEART_GAP,
    NAME_MIN_STRETCH,
  );
  // В шаблоне дата ровно под именем: тянем до его ширины, если это недалеко.
  const wanted = nameWidth ? nameWidth / ((ink.x2 - ink.x1) * fit.size) : 0;
  return {
    size: fit.size,
    stretch: wanted >= 0.8 && wanted <= 1.15 ? wanted : fit.stretch,
    x: RIGHT,
    y: Math.min(DATE.baseline, DATE.bottom - ink.y2 * fit.size),
  };
}

function place(
  key: TextKey,
  spec: EyesText,
  lines: string[],
  inks: Ink[],
  fit: Fit,
  shaper: TextShaper,
): PlacedText {
  const size = clampSize(fit.size);
  const k = size * fit.stretch;
  const style = { ...spec, size, stretch: fit.stretch };
  let box: Ink | null = null;
  const parts = lines.map((line, i) => {
    const ink = inks[i];
    const width = (ink.x2 - ink.x1) * k;
    const left = key === 'phrase' ? fit.x - width / 2 : fit.x - width;
    const y = fit.y + i * LINE_HEIGHT * size;
    const own = {
      x1: left,
      x2: left + width,
      y1: y + ink.y1 * size,
      y2: y + ink.y2 * size,
    };
    box = box
      ? {
          x1: Math.min(box.x1, own.x1),
          x2: Math.max(box.x2, own.x2),
          y1: Math.min(box.y1, own.y1),
          y2: Math.max(box.y2, own.y2),
        }
      : own;
    return shaper.outline(line, style, left - ink.x1 * k, y);
  });
  const b = box as unknown as Ink;
  return {
    key,
    d: parts.join(''),
    box: { x: b.x1, y: b.y1, w: b.x2 - b.x1, h: b.y2 - b.y1 },
    size,
    stretch: fit.stretch,
    x: fit.x,
    y: fit.y,
  };
}

/** Сдвигает и увеличивает кривые. Понимает M, L, C, Q и Z — других тут нет. */
export function transformPath(d: string, k: number, dx: number, dy: number) {
  let axis = 0;
  return d.replace(/[A-Za-z]|-?\d*\.?\d+(?:e-?\d+)?/gi, (token) => {
    if (/^[A-Za-z]$/.test(token)) {
      axis = 0;
      return token;
    }
    const value = Number(token) * k + (axis++ % 2 === 0 ? dx : dy);
    return String(Math.round(value * 1000) / 1000);
  });
}

function heartBox(state: EyesState, name: PlacedText | undefined): Box {
  if (!state.heart.auto) {
    const { x, y, scale } = state.heart;
    const w = HEART_BOX.w * scale;
    const h = HEART_BOX.h * scale;
    return { x: x - w / 2, y: y - h / 2, w, h };
  }
  if (!name) return HEART_BOX;
  const middle =
    name.y - (CAP / 2) * name.size + HEART_DROP * (name.size / NAME.size);
  return {
    x: name.box.x - HEART_GAP - HEART_BOX.w,
    y: middle - HEART_BOX.h / 2,
    w: HEART_BOX.w,
    h: HEART_BOX.h,
  };
}

const LABEL: Record<TextKey, string> = {
  phrase: 'Фраза',
  name: 'Имя',
  date: 'Дата',
};

const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Допуск на край листа: округлые буквы законно выступают на волос. */
const EDGE = 2;
const outside = (b: Box) =>
  b.x < -EDGE ||
  b.y < -EDGE ||
  b.x + b.w > SHEET.width + EDGE ||
  b.y + b.h > SHEET.height + EDGE;

/**
 * Собирает макет: что нарисовать и где.
 *
 * Одна и та же сборка идёт и на экран, и в PDF, и в PNG, поэтому файл
 * не может отличаться от того, что человек видел в редакторе.
 */
export function buildScene(state: EyesState, shaper: TextShaper): EyesScene {
  const texts: Partial<Record<TextKey, PlacedText>> = {};
  const warnings: string[] = [];
  const hasDate = linesOf('date', state.date.text).length > 0;

  for (const key of TEXT_KEYS) {
    const spec = state[key];
    const lines = linesOf(key, spec.text);
    if (lines.length === 0) continue;
    const inks = lines.map((line) =>
      shaper.measure(line, spec.weight, spec.tracking),
    );
    const fit = !spec.auto
      ? spec
      : key === 'phrase'
        ? fitPhrase(inks)
        : key === 'name'
          ? fitName(inks[0], hasDate)
          : fitDate(inks[0], texts.name?.box.w ?? null);
    const placed = place(key, spec, lines, inks, fit, shaper);
    texts[key] = placed;

    const missing = shaper.missing(lines.join(''), spec.weight);
    if (missing.length > 0) {
      warnings.push(
        `${LABEL[key]}: в шрифте нет ${missing.map((c) => `«${c}»`).join(', ')} — уберите или замените.`,
      );
    }
    if (outside(placed.box)) {
      warnings.push(`${LABEL[key]} выходит за край макета.`);
    }
  }

  const heart = heartBox(state, texts.name);
  if (outside(heart)) warnings.push('Сердечко выходит за край макета.');
  const parts: [string, Box | undefined][] = [
    ['Фраза', texts.phrase?.box],
    ['Имя', texts.name?.box],
    ['Дата', texts.date?.box],
    ['Сердечко', heart],
    ['Значки слева', ICONS_BOX],
  ];
  parts.forEach(([title, box], i) => {
    for (const [other, next] of parts.slice(i + 1)) {
      if (box && next && overlaps(box, next))
        warnings.push(`Накладываются: ${title.toLowerCase()} и ${other.toLowerCase()}.`);
    }
  });

  const scale = heart.w / HEART_BOX.w;
  const shapes: EyesShape[] = [
    ...HEADER_FILL.map((d, i) => ({ id: `head-${i}`, d })),
    ...HEADER_OUTLINE.map((d, i) => ({
      id: `line-${i}`,
      d,
      stroke: HEADER_OUTLINE_WIDTH,
    })),
    ...ICONS.map((d, i) => ({ id: `icon-${i}`, d })),
    {
      id: 'heart',
      d: transformPath(
        HEART,
        scale,
        heart.x - HEART_BOX.x * scale,
        heart.y - HEART_BOX.y * scale,
      ),
    },
    ...TEXT_KEYS.flatMap((key) => {
      const placed = texts[key];
      return placed ? [{ id: key, d: placed.d }] : [];
    }),
  ];

  return { shapes, texts, heart, warnings };
}

/** Берёт то, что подобрала программа, за начало ручной правки. */
export function manualText(spec: EyesText, placed?: PlacedText): EyesText {
  if (!spec.auto || !placed) return { ...spec, auto: false };
  const { size, stretch, x, y } = placed;
  return { ...spec, auto: false, size, stretch, x, y };
}
