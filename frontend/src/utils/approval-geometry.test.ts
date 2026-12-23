import { expect, it } from 'vitest';
import type { ApprovalSideState, MockupTemplate } from '../types/index';
import {
  fullWidthPlacement,
  isOutsidePrintArea,
  printRect,
} from './approval-geometry';

// Те же числа, что в approval-placement.spec.ts на сервере: кнопка «На всю
// ширину» обязана ставить принт туда же, куда его ставит загрузка.
const template = {
  printAreaX: 632,
  printAreaY: 1003,
  printAreaWidth: 932,
  printAreaHeight: 1165,
  printAreaWidthMm: 400,
  printAreaHeightMm: 500,
} as MockupTemplate;

it.each([
  [6732, 2453],
  [3396, 2925],
])('принт %i × %i — от края до края и к верху зоны', (w, h) => {
  const state = {
    ...fullWidthPlacement(w, h, template),
    rotation: 0,
  } as ApprovalSideState;
  const rect = printRect(state, template);
  expect(rect.left).toBeCloseTo(632);
  expect(rect.width).toBeCloseTo(932);
  expect(rect.top).toBeCloseTo(1003);
  expect(rect.height / rect.width).toBeCloseTo(h / w);
  expect(isOutsidePrintArea(state, template)).toBe(false);
});

it('высокий принт не вылезает из зоны', () => {
  const place = fullWidthPlacement(1000, 2000, template);
  expect(place.viewHeight).toBeCloseTo(1);
  expect(place.viewWidth).toBeLessThan(1);
});
