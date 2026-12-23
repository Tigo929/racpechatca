import { describe, expect, it } from 'vitest';
import {
  PHOTO_WINDOW as W,
  WINDOW_CENTER,
  alignByEyes,
  keepCovered,
  placePhoto,
  rotatePhoto,
  zoomPhoto,
} from './eyes-photo';
import type { EyesPhoto } from './eyes-state';
import { photoDpi } from '../print-editor/photo-window';
import { PRINT_DPI, withDpi } from '../print-editor/render';

/** Точка снимка на макете. */
function onSheet(photo: EyesPhoto, px: number, py: number) {
  const a = (photo.rotation * Math.PI) / 180;
  const x = (px - photo.width / 2) * photo.scale;
  const y = (py - photo.height / 2) * photo.scale;
  return {
    x: WINDOW_CENTER.x + photo.x + x * Math.cos(a) - y * Math.sin(a),
    y: WINDOW_CENTER.y + photo.y + x * Math.sin(a) + y * Math.cos(a),
  };
}

/** Все четыре угла окна попадают на снимок — дыр в принте нет. */
function covers(photo: EyesPhoto) {
  const a = (-photo.rotation * Math.PI) / 180;
  return [
    [-W.w / 2, -W.h / 2],
    [W.w / 2, -W.h / 2],
    [-W.w / 2, W.h / 2],
    [W.w / 2, W.h / 2],
  ].every(([cx, cy]) => {
    const x = cx - photo.x;
    const y = cy - photo.y;
    const px = (x * Math.cos(a) - y * Math.sin(a)) / photo.scale;
    const py = (x * Math.sin(a) + y * Math.cos(a)) / photo.scale;
    return (
      Math.abs(px) <= photo.width / 2 + 0.01 &&
      Math.abs(py) <= photo.height / 2 + 0.01
    );
  });
}

describe('фото в окне', () => {
  it('закрывает окно при любом сдвиге, наклоне и форме снимка', () => {
    for (const [w, h] of [
      [3000, 4000],
      [4000, 3000],
      [3366, 1004],
      [900, 250],
    ])
      for (const rotation of [0, 8, -33, 90, 180])
        for (const x of [-5000, 0, 5000]) {
          const photo = keepCovered({ ...placePhoto(w, h), rotation, x, y: x });
          expect(covers(photo), `${w}×${h} ${rotation}° ${x}`).toBe(true);
        }
  });

  it('по двум зрачкам выравнивает голову и ставит глаза на место', () => {
    const photo = placePhoto(3000, 3600);
    const a = { x: 1165, y: 1630 };
    const b = { x: 1792, y: 1546 };
    const placed = alignByEyes(photo, a, b);
    const left = onSheet(placed, a.x, a.y);
    const right = onSheet(placed, b.x, b.y);
    expect(left.y).toBeCloseTo(right.y, 3);
    expect((left.x - W.x) / W.w).toBeCloseTo(0.313, 3);
    expect((right.x - W.x) / W.w).toBeCloseTo(0.685, 3);
    expect((left.y - W.y) / W.h).toBeCloseTo(0.535, 3);
    // Порядок щелчков не важен.
    expect(alignByEyes(photo, b, a)).toEqual(placed);
  });

  it('два щелчка в одну точку ничего не ломают', () => {
    const photo = placePhoto(3000, 3600);
    expect(alignByEyes(photo, { x: 5, y: 5 }, { x: 5, y: 5 })).toBe(photo);
  });

  it('приближение и поворот держат середину окна', () => {
    const base = keepCovered({
      ...placePhoto(3000, 3600),
      scale: 1,
      x: 80,
      y: -60,
    });
    const zoomed = zoomPhoto(base, 2);
    expect([zoomed.x, zoomed.y]).toEqual([160, -120]);
    expect(rotatePhoto(base, 270).rotation).toBe(-90);
  });

  it('считает настоящие точки на дюйм', () => {
    expect(photoDpi({ ...placePhoto(3000, 3600), scale: 0.24 })).toBe(300);
  });
});

it('PNG получает разрешение печати, остальное не меняется', () => {
  // Самый маленький настоящий PNG: 1×1.
  const png = Uint8Array.from(
    atob(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    ),
    (c) => c.charCodeAt(0),
  );
  const out = withDpi(png, PRINT_DPI);
  expect(out.length).toBe(png.length + 21);
  expect(String.fromCharCode(...out.subarray(37, 41))).toBe('pHYs');
  expect(new DataView(out.buffer).getUint32(41)).toBe(11811);
  expect(out.subarray(54)).toEqual(png.subarray(33));
});
