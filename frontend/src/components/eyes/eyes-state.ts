import {
  PT_PER_INCH,
  isRaw,
  num,
  parsePhoto,
  type PlacedPhoto,
} from '../print-editor/photo-window';
import { sheetMm } from '../print-editor/render';

/**
 * Что хранит макет «Глаза»: тексты, фото и их положение.
 *
 * Все размеры — пункты от левого верхнего угла макета, как в Illustrator:
 * 72 пункта в дюйме. Макет нарисован на 28,76 см в ширину, а печатают его
 * на 28,5 см — все готовые файлы уменьшаем при сохранении (PRINT_SCALE).
 */

export const SHEET = { width: 815.116, height: 702.047 } as const;
/** Ширина отпечатка — указание владельца от 28.12.2026. */
const PRINT_WIDTH_MM = 285;
/** Во сколько раз отпечаток отличается от нарисованного. */
export const PRINT_SCALE =
  ((PRINT_WIDTH_MM / 25.4) * PT_PER_INCH) / SHEET.width;
/** Лист готового файла, пункты. */
export const PRINT_SHEET = {
  width: SHEET.width * PRINT_SCALE,
  height: SHEET.height * PRINT_SCALE,
};
/** Размер отпечатка: по нему ставят макет на лист согласования. */
export const SHEET_MM = sheetMm(PRINT_SHEET);

export type EyesInk = 'white' | 'black';
export type TextKey = 'phrase' | 'name' | 'date';
export const TEXT_KEYS: readonly TextKey[] = ['phrase', 'name', 'date'];

/** Начертания PF Adamant Sans Pro от тонкого к самому жирному. */
export const EYES_WEIGHTS = [
  { value: 'Thin', label: 'Тонкий' },
  { value: 'Light', label: 'Светлый' },
  { value: 'Regular', label: 'Обычный' },
  { value: 'Medium', label: 'Средний' },
  { value: 'SemiBold', label: 'Полужирный' },
  { value: 'Bold', label: 'Жирный' },
  { value: 'XBold', label: 'Очень жирный' },
  { value: 'Black', label: 'Чёрный (Black)' },
] as const;
export type EyesWeight = (typeof EYES_WEIGHTS)[number]['value'];

export interface EyesText {
  text: string;
  weight: EyesWeight;
  /** Расстояние между буквами, тысячные доли размера шрифта — как в Illustrator. */
  tracking: number;
  /** Программа сама вписывает текст в место. Любая правка руками выключает. */
  auto: boolean;
  size: number;
  /** Ширина букв: 1 — как нарисованы, 0.64 — сжаты до 64 %. */
  stretch: number;
  /** Опорная точка: у фразы — середина, у имени и даты — правый край. */
  x: number;
  /** Линия, на которой стоят буквы первой строки. */
  y: number;
}

export type EyesPhoto = PlacedPhoto;

export interface EyesHeart {
  /** Стоит слева от имени и двигается вместе с ним. */
  auto: boolean;
  x: number;
  y: number;
  scale: number;
}

export interface EyesState {
  version: 1;
  ink: EyesInk;
  phrase: EyesText;
  name: EyesText;
  date: EyesText;
  heart: EyesHeart;
  photo: EyesPhoto | null;
}

const LIMITS = {
  size: [6, 300],
  stretch: [0.3, 2.5],
  tracking: [-100, 400],
  heart: [0.3, 3],
} as const;

export function clamp(value: number, [min, max]: readonly [number, number]) {
  return Math.min(max, Math.max(min, value));
}
export const clampSize = (v: number) => clamp(v, LIMITS.size);
export const clampStretch = (v: number) => clamp(v, LIMITS.stretch);
export const clampTracking = (v: number) => clamp(v, LIMITS.tracking);
export const clampHeart = (v: number) => clamp(v, LIMITS.heart);

function emptyText(x: number, y: number, size: number): EyesText {
  return {
    text: '',
    weight: 'Black',
    tracking: 0,
    auto: true,
    size,
    stretch: 1,
    x,
    y,
  };
}

export function emptyEyesState(ink: EyesInk): EyesState {
  return {
    version: 1,
    ink,
    phrase: emptyText(408, 564, 52),
    name: emptyText(813.5, 650, 95),
    date: emptyText(813.5, 698, 52),
    heart: { auto: true, x: 505.25, y: 622.2, scale: 1 },
    photo: null,
  };
}

/** Краска под футболку: на белой белый текст не виден. */
export function inkForShirt(color: string | null | undefined): EyesInk {
  return /бел|white|молоч|беж/i.test(color ?? '') ? 'black' : 'white';
}

function parseText(value: unknown, base: EyesText): EyesText {
  if (!isRaw(value)) return base;
  const weight = EYES_WEIGHTS.find((w) => w.value === value.weight)?.value;
  return {
    text: typeof value.text === 'string' ? value.text : base.text,
    weight: weight ?? base.weight,
    tracking: clampTracking(num(value.tracking, base.tracking)),
    auto: value.auto !== false,
    size: clampSize(num(value.size, base.size)),
    stretch: clampStretch(num(value.stretch, base.stretch)),
    x: num(value.x, base.x),
    y: num(value.y, base.y),
  };
}

/**
 * Раскладка из базы. Непонятное заменяем умолчанием, а не роняем редактор:
 * открыть макет без одной настройки лучше, чем не открыть вовсе.
 */
export function parseEyesState(value: unknown, ink: EyesInk): EyesState {
  const base = emptyEyesState(ink);
  if (!isRaw(value)) return base;
  const heart = isRaw(value.heart) ? value.heart : {};
  return {
    version: 1,
    ink: value.ink === 'white' || value.ink === 'black' ? value.ink : ink,
    phrase: parseText(value.phrase, base.phrase),
    name: parseText(value.name, base.name),
    date: parseText(value.date, base.date),
    heart: {
      auto: heart.auto !== false,
      x: num(heart.x, base.heart.x),
      y: num(heart.y, base.heart.y),
      scale: clampHeart(num(heart.scale, 1)),
    },
    photo: parsePhoto(value.photo),
  };
}
