import type { EnumApprovalSide, ItemTshirt } from '../../types/index';
import { MAX_MM, MIN_MM } from '../../utils/approval-geometry';
import { isRaw, num } from '../print-editor/photo-window';

/** Принт клиента печатают на 28,5 см по длинной стороне (25.12.2026). */
export const DEFAULT_LONG_MM = 285;

export interface CustomPrint {
  /** Длинная сторона отпечатка. Короткая следует из пропорций фото. */
  longMm: number;
  /** Сторона футболки: у печати с двух сторон принтов два. */
  side: EnumApprovalSide;
}

export function parseCustomPrint(value: unknown): CustomPrint {
  const raw = isRaw(value) ? value : {};
  return {
    longMm: num(raw.longMm, DEFAULT_LONG_MM),
    side: raw.side === 'BACK' ? 'BACK' : 'FRONT',
  };
}

/** Размер отпечатка: длинная сторона задана, вторая по пропорциям фото. */
export function printSizeMm(width: number, height: number, longMm: number) {
  const k = longMm / Math.max(width, height);
  return { widthMm: Math.round(width * k), heightMm: Math.round(height * k) };
}

/** Вписали ширину или высоту — какой стала длинная сторона. */
export function longFrom(
  mm: number,
  edited: number,
  width: number,
  height: number,
): number {
  const long = (mm * Math.max(width, height)) / edited;
  return Math.min(MAX_MM, Math.max(MIN_MM, long));
}

/** Стороны, на которые нужен принт. */
export function printSides(item: ItemTshirt): EnumApprovalSide[] {
  if (item.printLocation === 'FRONT_BACK') return ['FRONT', 'BACK'];
  return [item.printLocation === 'BACK' ? 'BACK' : 'FRONT'];
}
