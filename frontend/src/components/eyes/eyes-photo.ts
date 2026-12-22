import { PT_PER_INCH, type EyesPhoto } from './eyes-state';

/** Окно под фото — «переменная1» в шаблоне владельца. */
export const PHOTO_WINDOW = { x: 1.7, y: 262.4, w: 811.8, h: 242 } as const;

export const WINDOW_CENTER = {
  x: PHOTO_WINDOW.x + PHOTO_WINDOW.w / 2,
  y: PHOTO_WINDOW.y + PHOTO_WINDOW.h / 2,
} as const;

interface Point {
  x: number;
  y: number;
}

/**
 * Где в окне стоят зрачки — доли ширины и высоты.
 *
 * Сняты с готовых макетов владельца. Чуть ниже середины, потому что
 * верхнюю четверть окна закрывают буквы третьей строки «ONLY YOU».
 */
const PUPILS = { left: 0.313, right: 0.685, y: 0.535 } as const;

const rad = (deg: number) => (deg * Math.PI) / 180;
function rotate(p: Point, deg: number): Point {
  const c = Math.cos(rad(deg));
  const s = Math.sin(rad(deg));
  return { x: p.x * c - p.y * s, y: p.x * s + p.y * c };
}

/**
 * Не даёт фото оставить в окне пустой угол.
 *
 * Пустота в окне — это дыра в принте: на футболке там окажется ткань.
 * Поэтому после любого движения снимок подтягивается и, если нужно,
 * чуть увеличивается, пока не закроет окно целиком.
 */
export function keepCovered(photo: EyesPhoto): EyesPhoto {
  const c = Math.abs(Math.cos(rad(photo.rotation)));
  const s = Math.abs(Math.sin(rad(photo.rotation)));
  const { w, h } = PHOTO_WINDOW;
  // Половины окна в осях самого снимка.
  const halfX = (w * c + h * s) / 2;
  const halfY = (w * s + h * c) / 2;
  const scale = Math.max(
    photo.scale,
    (2 * halfX) / photo.width,
    (2 * halfY) / photo.height,
  );
  const shift = rotate({ x: photo.x, y: photo.y }, -photo.rotation);
  const limitX = Math.max(0, (photo.width * scale) / 2 - halfX);
  const limitY = Math.max(0, (photo.height * scale) / 2 - halfY);
  const back = rotate(
    {
      x: Math.min(limitX, Math.max(-limitX, shift.x)),
      y: Math.min(limitY, Math.max(-limitY, shift.y)),
    },
    photo.rotation,
  );
  return { ...photo, scale, x: back.x, y: back.y };
}

/** Новое фото: во всю ширину окна, по середине. Дальше его двигают. */
export function placePhoto(width: number, height: number, gray = false) {
  return keepCovered({ width, height, x: 0, y: 0, scale: 0, rotation: 0, gray });
}

/** Увеличение вокруг середины окна: то, что в центре, на месте и остаётся. */
export function zoomPhoto(photo: EyesPhoto, scale: number): EyesPhoto {
  const next = keepCovered({ ...photo, x: 0, y: 0, scale }).scale;
  const k = next / photo.scale;
  return keepCovered({
    ...photo,
    scale: next,
    x: photo.x * k,
    y: photo.y * k,
  });
}

export function rotatePhoto(photo: EyesPhoto, rotation: number): EyesPhoto {
  const turned = ((((rotation + 180) % 360) + 360) % 360) - 180;
  const shift = rotate({ x: photo.x, y: photo.y }, turned - photo.rotation);
  return keepCovered({ ...photo, rotation: turned, x: shift.x, y: shift.y });
}

/**
 * Расставляет фото по двум зрачкам, отмеченным на снимке.
 *
 * Два щелчка заменяют кадрирование в Photoshop: отсюда известны и масштаб,
 * и наклон головы, и место. Порядок щелчков не важен.
 */
export function alignByEyes(
  photo: EyesPhoto,
  first: Point,
  second: Point,
): EyesPhoto {
  const [a, b] = first.x <= second.x ? [first, second] : [second, first];
  const distance = Math.hypot(b.x - a.x, b.y - a.y);
  if (distance < 2) return photo;
  const scale = (PHOTO_WINDOW.w * (PUPILS.right - PUPILS.left)) / distance;
  const rotation = (-Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  const middle = rotate(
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

/** Сколько настоящих точек снимка придётся на дюйм отпечатка. */
export function photoDpi(photo: EyesPhoto): number {
  return Math.round(PT_PER_INCH / photo.scale);
}

export function photoQuality(dpi: number): 'good' | 'fair' | 'poor' {
  if (dpi >= 150) return 'good';
  return dpi >= 90 ? 'fair' : 'poor';
}
