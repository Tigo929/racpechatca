import { PHOTO_WINDOW, photoDpi } from './eyes-photo';
import type { EyesScene } from './eyes-layout';
import {
  PT_PER_INCH,
  SHEET,
  type EyesInk,
  type EyesPhoto,
} from './eyes-state';

/** Разрешение PNG для печати. Вдвое выше обычных 300 — края букв чище. */
export const PRINT_DPI = 600;
/** Для листа согласования: сервер всё равно хранит не больше 4000 точек. */
export const SHEET_DPI = 300;

export interface EyesArtwork {
  scene: EyesScene;
  ink: EyesInk;
  photo: EyesPhoto | null;
  image: HTMLImageElement | null;
}

/** Предел острия у контура — как в шаблоне Illustrator. */
export const MITER = 4;

const INK = { white: '#ffffff', black: '#000000' } as const;

function newCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width);
  canvas.height = Math.round(height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Браузеру не хватило памяти на картинку');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return { canvas, ctx };
}

/** Полоса с глазами в нужном разрешении — вырезанная, повёрнутая, цветная или ч/б. */
function photoStrip(photo: EyesPhoto, image: HTMLImageElement, dpi: number) {
  const k = dpi / PT_PER_INCH;
  const { canvas, ctx } = newCanvas(PHOTO_WINDOW.w * k, PHOTO_WINDOW.h * k);
  ctx.scale(k, k);
  ctx.translate(PHOTO_WINDOW.w / 2 + photo.x, PHOTO_WINDOW.h / 2 + photo.y);
  ctx.rotate((photo.rotation * Math.PI) / 180);
  ctx.scale(photo.scale, photo.scale);
  ctx.drawImage(image, -photo.width / 2, -photo.height / 2, photo.width, photo.height);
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

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number) {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) =>
        blob ? resolve(blob) : reject(new Error('Не удалось собрать картинку')),
      type,
      quality,
    ),
  );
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
  const out = new Uint8Array(png.length + chunk.length);
  out.set(png.subarray(0, afterHeader));
  out.set(chunk, afterHeader);
  out.set(png.subarray(afterHeader), afterHeader + chunk.length);
  return out;
}

/** PNG с прозрачным фоном: на ткань ляжет только сам принт. */
export async function renderPng(art: EyesArtwork, dpi: number): Promise<Blob> {
  const k = dpi / PT_PER_INCH;
  const { canvas, ctx } = newCanvas(SHEET.width * k, SHEET.height * k);
  ctx.scale(k, k);
  if (art.photo && art.image) {
    ctx.drawImage(
      photoStrip(art.photo, art.image, dpi),
      PHOTO_WINDOW.x,
      PHOTO_WINDOW.y,
      PHOTO_WINDOW.w,
      PHOTO_WINDOW.h,
    );
  }
  ctx.fillStyle = ctx.strokeStyle = INK[art.ink];
  ctx.miterLimit = MITER;
  for (const shape of art.scene.shapes) {
    const path = new Path2D(shape.d);
    if (shape.stroke) {
      ctx.lineWidth = shape.stroke;
      ctx.stroke(path);
    } else ctx.fill(path);
  }
  const plain = await toBlob(canvas, 'image/png');
  const bytes = withDpi(new Uint8Array(await plain.arrayBuffer()), dpi);
  return new Blob([bytes as BlobPart], { type: 'image/png' });
}

/**
 * PDF: буквы и графика — кривыми, фото — в своём разрешении.
 *
 * Шрифт в файл не кладём: кривые не слетят ни на какой машине.
 */
export async function renderPdf(art: EyesArtwork): Promise<Blob> {
  const { PDFDocument, PDFNumber, PDFOperator, PDFOperatorNames, rgb } =
    await import('pdf-lib');
  const doc = await PDFDocument.create();
  doc.setTitle('Глаза');
  const page = doc.addPage([SHEET.width, SHEET.height]);

  if (art.photo && art.image) {
    /*
     * Меньше 300 точек не даём: при увеличении слабого снимка печать сама
     * сгладит грубее, чем браузер. Больше 600 глаз на ткани не увидит.
     */
    const dpi = Math.min(PRINT_DPI, Math.max(300, photoDpi(art.photo)));
    const strip = await toBlob(
      photoStrip(art.photo, art.image, dpi),
      'image/jpeg',
      1,
    );
    page.drawImage(await doc.embedJpg(await strip.arrayBuffer()), {
      x: PHOTO_WINDOW.x,
      y: SHEET.height - PHOTO_WINDOW.y - PHOTO_WINDOW.h,
      width: PHOTO_WINDOW.w,
      height: PHOTO_WINDOW.h,
    });
  }

  // Острые углы контурных букв — как в шаблоне, а не длинными шипами.
  page.pushOperators(
    PDFOperator.of(PDFOperatorNames.SetLineMiterLimit, [PDFNumber.of(MITER)]),
  );
  const color = art.ink === 'white' ? rgb(1, 1, 1) : rgb(0, 0, 0);
  for (const shape of art.scene.shapes) {
    page.drawSvgPath(shape.d, {
      x: 0,
      y: SHEET.height,
      ...(shape.stroke
        ? { borderColor: color, borderWidth: shape.stroke }
        : { color }),
    });
  }
  return new Blob([(await doc.save()) as BlobPart], { type: 'application/pdf' });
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
