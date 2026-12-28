import { PT_PER_INCH } from '../print-editor/photo-window';
import {
  newCanvas,
  photoJpeg,
  photoStrip,
  toPng,
} from '../print-editor/render';
import { PHOTO_WINDOW } from './eyes-photo';
import type { EyesScene } from './eyes-layout';
import {
  PRINT_SCALE,
  PRINT_SHEET,
  SHEET,
  type EyesInk,
  type EyesPhoto,
} from './eyes-state';

export interface EyesArtwork {
  scene: EyesScene;
  ink: EyesInk;
  photo: EyesPhoto | null;
  image: HTMLImageElement | null;
}

/** Предел острия у контура — как в шаблоне Illustrator. */
export const MITER = 4;

const INK = { white: '#ffffff', black: '#000000' } as const;

/** PNG с прозрачным фоном: на ткань ляжет только сам принт. */
export async function renderPng(art: EyesArtwork, dpi: number): Promise<Blob> {
  const k = (dpi / PT_PER_INCH) * PRINT_SCALE;
  const { canvas, ctx } = newCanvas(SHEET.width * k, SHEET.height * k);
  ctx.scale(k, k);
  if (art.photo && art.image) {
    ctx.drawImage(
      photoStrip(art.photo, art.image, PHOTO_WINDOW, dpi * PRINT_SCALE),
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
  return toPng(canvas, dpi);
}

/**
 * PDF: буквы и графика — кривыми, фото — в своём разрешении.
 *
 * Шрифт в файл не кладём: кривые не слетят ни на какой машине.
 */
export async function renderPdf(art: EyesArtwork): Promise<Blob> {
  const {
    PDFDocument,
    PDFNumber,
    PDFOperator,
    PDFOperatorNames,
    concatTransformationMatrix,
    rgb,
  } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  doc.setTitle('Глаза');
  const page = doc.addPage([PRINT_SHEET.width, PRINT_SHEET.height]);
  // Дальше рисуем в координатах макета: до размера печати их ужимает лист.
  page.pushOperators(
    concatTransformationMatrix(PRINT_SCALE, 0, 0, PRINT_SCALE, 0, 0),
  );

  if (art.photo && art.image) {
    const strip = await photoJpeg(art.photo, art.image, PHOTO_WINDOW);
    page.drawImage(await doc.embedJpg(strip), {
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
  return new Blob([(await doc.save()) as BlobPart], {
    type: 'application/pdf',
  });
}
