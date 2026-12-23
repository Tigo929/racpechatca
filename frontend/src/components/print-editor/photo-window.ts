/**
 * Фото в окне макета: положение, поворот, увеличение.
 *
 * Окно — прямоугольник на макете: полоса с глазами или буква. Все размеры —
 * пункты от левого верхнего угла макета, как в Illustrator: 72 в дюйме.
 */

export const PT_PER_INCH = 72;

export interface PhotoWindow {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PlacedPhoto {
  width: number;
  height: number;
  /** Сдвиг середины снимка от середины окна. */
  x: number;
  y: number;
  /** Пунктов макета в одном пикселе снимка. */
  scale: number;
  rotation: number;
  gray: boolean;
}

export interface Point {
  x: number;
  y: number;
}

const rad = (deg: number) => (deg * Math.PI) / 180;

export function rotate(p: Point, deg: number): Point {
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
export function keepCovered<P extends PlacedPhoto>(
  photo: P,
  { w, h }: PhotoWindow,
): P {
  const c = Math.abs(Math.cos(rad(photo.rotation)));
  const s = Math.abs(Math.sin(rad(photo.rotation)));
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

/** Новое фото: самое мелкое, каким оно ещё закрывает окно, по середине. */
export function placePhoto(
  width: number,
  height: number,
  window: PhotoWindow,
  gray = false,
): PlacedPhoto {
  return keepCovered(
    { width, height, x: 0, y: 0, scale: 0, rotation: 0, gray },
    window,
  );
}

/** Увеличение вокруг середины окна: то, что в центре, на месте и остаётся. */
export function zoomPhoto<P extends PlacedPhoto>(
  photo: P,
  scale: number,
  window: PhotoWindow,
): P {
  const next = keepCovered({ ...photo, x: 0, y: 0, scale }, window).scale;
  const k = next / photo.scale;
  return keepCovered(
    { ...photo, scale: next, x: photo.x * k, y: photo.y * k },
    window,
  );
}

export function rotatePhoto<P extends PlacedPhoto>(
  photo: P,
  rotation: number,
  window: PhotoWindow,
): P {
  const turned = ((((rotation + 180) % 360) + 360) % 360) - 180;
  const shift = rotate({ x: photo.x, y: photo.y }, turned - photo.rotation);
  return keepCovered(
    { ...photo, rotation: turned, x: shift.x, y: shift.y },
    window,
  );
}

/** Где стоит снимок — для <image> на холсте редактора. */
export function photoTransform(photo: PlacedPhoto, window: PhotoWindow) {
  return [
    `translate(${window.x + window.w / 2 + photo.x} ${window.y + window.h / 2 + photo.y})`,
    `rotate(${photo.rotation})`,
    `scale(${photo.scale})`,
    `translate(${-photo.width / 2} ${-photo.height / 2})`,
  ].join(' ');
}

/** Сколько настоящих точек снимка придётся на дюйм отпечатка. */
export function photoDpi(photo: PlacedPhoto): number {
  return Math.round(PT_PER_INCH / photo.scale);
}

export function photoQuality(dpi: number): 'good' | 'fair' | 'poor' {
  if (dpi >= 150) return 'good';
  return dpi >= 90 ? 'fair' : 'poor';
}

type Raw = Record<string, unknown>;
export const isRaw = (value: unknown): value is Raw =>
  typeof value === 'object' && value !== null;
export const num = (value: unknown, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

/** Положение фото из базы; без размеров оно бесполезно — считаем, что его нет. */
export function parsePhoto(value: unknown): PlacedPhoto | null {
  if (!isRaw(value)) return null;
  const width = num(value.width, 0);
  const height = num(value.height, 0);
  const scale = num(value.scale, 0);
  if (width <= 0 || height <= 0 || scale <= 0) return null;
  return {
    width,
    height,
    scale,
    x: num(value.x, 0),
    y: num(value.y, 0),
    rotation: num(value.rotation, 0),
    gray: value.gray === true,
  };
}
