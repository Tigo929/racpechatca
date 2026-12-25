import {
  PT_PER_INCH,
  type PhotoWindow,
  type PlacedPhoto,
} from './photo-window';

/** Общее для готовых файлов макета: картинка, вырезка фото, PNG и JPEG. */

/** Разрешение готового макета. Больше 300 печати на ткани не нужно. */
export const PRINT_DPI = 300;

/** Размер отпечатка: по нему ставят макет на лист согласования. */
export function sheetMm(sheet: { width: number; height: number }) {
  const mm = (pt: number) => Math.round((pt / PT_PER_INCH) * 254) / 10;
  return { widthMm: mm(sheet.width), heightMm: mm(sheet.height) };
}

export function newCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width);
  canvas.height = Math.round(height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Браузеру не хватило памяти на картинку');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return { canvas, ctx };
}

/** Окно с фото в нужном разрешении — вырезанное, повёрнутое, цветное или ч/б. */
export function photoStrip(
  photo: PlacedPhoto,
  image: HTMLImageElement,
  window: PhotoWindow,
  dpi: number,
) {
  const k = dpi / PT_PER_INCH;
  const { canvas, ctx } = newCanvas(window.w * k, window.h * k);
  ctx.scale(k, k);
  ctx.translate(window.w / 2 + photo.x, window.h / 2 + photo.y);
  ctx.rotate((photo.rotation * Math.PI) / 180);
  ctx.scale(photo.scale, photo.scale);
  ctx.drawImage(
    image,
    -photo.width / 2,
    -photo.height / 2,
    photo.width,
    photo.height,
  );
  if (photo.gray) {
    // Не через ctx.filter: Safari его не знает и молча оставил бы цвет.
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const p = data.data;
    for (let i = 0; i < p.length; i += 4) {
      const luma = 0.2126 * p[i] + 0.7152 * p[i + 1] + 0.0722 * p[i + 2];
      p[i] = p[i + 1] = p[i + 2] = luma;
    }
    ctx.putImageData(data, 0, 0);
  }
  return canvas;
}

export function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number) {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) =>
        blob ? resolve(blob) : reject(new Error('Не удалось собрать картинку')),
      type,
      quality,
    ),
  );
}

/** Вырезка фото для PDF — в том же разрешении, что и PNG. */
export async function photoJpeg(
  photo: PlacedPhoto,
  image: HTMLImageElement,
  window: PhotoWindow,
): Promise<ArrayBuffer> {
  const blob = await toBlob(
    photoStrip(photo, image, window, PRINT_DPI),
    'image/jpeg',
    1,
  );
  return blob.arrayBuffer();
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

/**
 * Записывает в PNG его разрешение.
 *
 * Браузер сохраняет картинку без него, и программа печати открыла бы макет
 * в 72 точках на дюйм — больше двух метров шириной вместо 28,8 см.
 * Прежнюю запись убираем: файл клиента мог прийти со своей.
 */
export function withDpi(png: Uint8Array, dpi: number): Uint8Array {
  const chunk = new Uint8Array(21);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, 9);
  chunk.set([0x70, 0x48, 0x59, 0x73], 4); // pHYs
  const perMeter = Math.round(dpi / 0.0254);
  view.setUint32(8, perMeter);
  view.setUint32(12, perMeter);
  chunk[16] = 1;
  let crc = 0xffffffff;
  for (const byte of chunk.subarray(4, 17))
    crc = CRC[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  view.setUint32(17, (crc ^ 0xffffffff) >>> 0);

  const afterHeader = 33; // подпись 8 + блок IHDR 25
  const source = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const rest: Uint8Array[] = [];
  for (let at = afterHeader; at + 8 <= png.length; ) {
    const end = at + 12 + source.getUint32(at);
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
    if (type === 'IDAT') {
      // Запись о размере бывает только перед самой картинкой.
      rest.push(png.subarray(at));
      break;
    }
    if (type !== 'pHYs') rest.push(png.subarray(at, end));
    at = end;
  }
  const parts = [png.subarray(0, afterHeader), chunk, ...rest];
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export async function toPng(canvas: HTMLCanvasElement, dpi: number) {
  const plain = await toBlob(canvas, 'image/png');
  const bytes = withDpi(new Uint8Array(await plain.arrayBuffer()), dpi);
  return new Blob([bytes as BlobPart], { type: 'image/png' });
}

export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Фото не открылось'));
    image.src = url;
  });
}

export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
