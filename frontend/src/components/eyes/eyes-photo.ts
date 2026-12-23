import * as frame from '../print-editor/photo-window';
import type { EyesPhoto } from './eyes-state';

/** Окно под фото — «переменная1» в шаблоне владельца. */
export const PHOTO_WINDOW = { x: 1.7, y: 262.4, w: 811.8, h: 242 } as const;

export const WINDOW_CENTER = {
  x: PHOTO_WINDOW.x + PHOTO_WINDOW.w / 2,
  y: PHOTO_WINDOW.y + PHOTO_WINDOW.h / 2,
} as const;

/**
 * Где в окне стоят зрачки — доли ширины и высоты.
 *
 * Сняты с готовых макетов владельца. Чуть ниже середины, потому что
 * верхнюю четверть окна закрывают буквы третьей строки «ONLY YOU».
 */
const PUPILS = { left: 0.313, right: 0.685, y: 0.535 } as const;

export const keepCovered = (photo: EyesPhoto) =>
  frame.keepCovered(photo, PHOTO_WINDOW);
/** Новое фото: во всю ширину окна, по середине. Дальше его двигают. */
export const placePhoto = (width: number, height: number, gray = false) =>
  frame.placePhoto(width, height, PHOTO_WINDOW, gray);
export const zoomPhoto = (photo: EyesPhoto, scale: number) =>
  frame.zoomPhoto(photo, scale, PHOTO_WINDOW);
export const rotatePhoto = (photo: EyesPhoto, rotation: number) =>
  frame.rotatePhoto(photo, rotation, PHOTO_WINDOW);

/**
 * Расставляет фото по двум зрачкам, отмеченным на снимке.
 *
 * Два щелчка заменяют кадрирование в Photoshop: отсюда известны и масштаб,
 * и наклон головы, и место. Порядок щелчков не важен.
 */
export function alignByEyes(
  photo: EyesPhoto,
  first: frame.Point,
  second: frame.Point,
): EyesPhoto {
  const [a, b] = first.x <= second.x ? [first, second] : [second, first];
  const distance = Math.hypot(b.x - a.x, b.y - a.y);
  if (distance < 2) return photo;
  const scale = (PHOTO_WINDOW.w * (PUPILS.right - PUPILS.left)) / distance;
  const rotation = (-Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  const middle = frame.rotate(
    {
      x: ((a.x + b.x) / 2 - photo.width / 2) * scale,
      y: ((a.y + b.y) / 2 - photo.height / 2) * scale,
    },
    rotation,
  );
  return keepCovered({
    ...photo,
    scale,
    rotation,
    x: PHOTO_WINDOW.w * ((PUPILS.left + PUPILS.right) / 2 - 0.5) - middle.x,
    y: PHOTO_WINDOW.h * (PUPILS.y - 0.5) - middle.y,
  });
}
