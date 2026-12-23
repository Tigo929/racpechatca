import type { PDFOperator } from 'pdf-lib';
import { PT_PER_INCH } from '../print-editor/photo-window';
import {
  newCanvas,
  photoJpeg,
  photoStrip,
  toPng,
} from '../print-editor/render';
import { LETTERS, SHEET, WORD_LABEL } from './papa-letters';
import type { PapaState } from './papa-state';

export interface PapaArtwork {
  state: PapaState;
  /** Снимки по буквам; null — буква пустая. */
  images: (HTMLImageElement | null)[];
}

/** PNG с прозрачным фоном: на ткань лягут только сами буквы. */
export async function renderPapaPng(
  { state, images }: PapaArtwork,
  dpi: number,
): Promise<Blob> {
  const k = dpi / PT_PER_INCH;
  const { canvas, ctx } = newCanvas(SHEET.width * k, SHEET.height * k);
  ctx.scale(k, k);
  LETTERS[state.word].forEach(({ window, d }, i) => {
    const photo = state.letters[i];
    const image = images[i];
    if (!photo || !image) return;
    ctx.save();
    ctx.clip(new Path2D(d));
    ctx.drawImage(
      photoStrip(photo, image, window, dpi),
      window.x,
      window.y,
      window.w,
      window.h,
    );
    ctx.restore();
  });
  return toPng(canvas, dpi);
}

/** PDF: буквы вырезаны кривыми, фото — в своём разрешении. */
export async function renderPapaPdf({
  state,
  images,
}: PapaArtwork): Promise<Blob> {
  const pdf = await import('pdf-lib');
  const doc = await pdf.PDFDocument.create();
  doc.setTitle(WORD_LABEL[state.word]);
  const page = doc.addPage([SHEET.width, SHEET.height]);

  for (const [i, { window, path }] of LETTERS[state.word].entries()) {
    const photo = state.letters[i];
    const image = images[i];
    if (!photo || !image) continue;
    // В PDF высота считается снизу вверх.
    const up = (y: number) => SHEET.height - y;
    const outline: PDFOperator[] = path.map((c) =>
      c[0] === 'C'
        ? pdf.appendBezierCurve(c[1], up(c[2]), c[3], up(c[4]), c[5], up(c[6]))
        : c[0] === 'M'
          ? pdf.moveTo(c[1], up(c[2]))
          : pdf.lineTo(c[1], up(c[2])),
    );
    const jpeg = await doc.embedJpg(await photoJpeg(photo, image, window));
    page.pushOperators(
      pdf.pushGraphicsState(),
      ...outline,
      pdf.closePath(),
      pdf.clip(),
      pdf.endPath(),
    );
    page.drawImage(jpeg, {
      x: window.x,
      y: up(window.y + window.h),
      width: window.w,
      height: window.h,
    });
    page.pushOperators(pdf.popGraphicsState());
  }
  return new Blob([(await doc.save()) as BlobPart], {
    type: 'application/pdf',
  });
}
