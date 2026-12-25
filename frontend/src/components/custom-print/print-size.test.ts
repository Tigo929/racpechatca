import { expect, it } from 'vitest';
import type { ItemTshirt } from '../../types/index';
import {
  DEFAULT_LONG_MM,
  longFrom,
  parseCustomPrint,
  printSides,
  printSizeMm,
} from './print-size';

it('по умолчанию длинная сторона 28,5 см, вторая — по пропорциям фото', () => {
  const { longMm } = parseCustomPrint({});
  expect(longMm).toBe(DEFAULT_LONG_MM);
  expect(printSizeMm(4000, 3000, longMm)).toEqual({
    widthMm: 285,
    heightMm: 214,
  });
  expect(printSizeMm(3000, 4000, longMm)).toEqual({
    widthMm: 214,
    heightMm: 285,
  });
});

it('вписали ширину или высоту — вторая сторона подтягивается', () => {
  // У вертикального фото правят короткую сторону — ширину.
  expect(printSizeMm(3000, 4000, longFrom(300, 3000, 3000, 4000))).toEqual({
    widthMm: 300,
    heightMm: 400,
  });
  // Больше 60 см не печатаем.
  expect(longFrom(600, 1000, 1000, 4000)).toBe(600);
});

it('печать с двух сторон — два принта, на спине — один на спину', () => {
  const at = (printLocation: string) =>
    printSides({ printLocation } as ItemTshirt);
  expect(at('FRONT_BACK')).toEqual(['FRONT', 'BACK']);
  expect(at('BACK')).toEqual(['BACK']);
  expect(at('FRONT')).toEqual(['FRONT']);
});
