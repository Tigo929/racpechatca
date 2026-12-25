import { PT_PER_INCH } from '../print-editor/photo-window';
import {
  PRINT_DPI,
  loadImage,
  newCanvas,
  toBlob,
  toPng,
  withDpi,
} from '../print-editor/render';

const MM_PER_INCH = 25.4;

/** Фото в пикселях печати. Мелкое не растягиваем: резче оно не станет. */
async function draw(source: Blob, longMm: number) {
  const url = URL.createObjectURL(source);
  try {
    const image = await loadImage(url);
    const { naturalWidth: w, naturalHeight: h } = image;
    const long = Math.max(w, h);
    const inches = longMm / MM_PER_INCH;
    const k = Math.min(1, (inches * PRINT_DPI) / long);
    const { canvas, ctx } = newCanvas(w * k, h * k);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return { canvas, ctx, dpi: (long * k) / inches, untouched: k === 1 };
  } finally {
    URL.revokeObjectURL(url);
  }
}

type Drawn = Awaited<ReturnType<typeof draw>>;

/**
 * PNG без потерь, в сантиметрах заказа.
 *
 * Готовый PNG клиента не пересобираем вовсе — только вписываем размер:
 * браузер, перерисовывая, портит полупрозрачные края.
 */
async function pngOf(source: Blob, { canvas, dpi, untouched }: Drawn) {
  if (source.type !== 'image/png' || !untouched) return toPng(canvas, dpi);
  const bytes = withDpi(new Uint8Array(await source.arrayBuffer()), dpi);
  return new Blob([bytes as BlobPart], { type: 'image/png' });
}

export async function renderPrintPng(
  source: Blob,
  longMm: number,
): Promise<Blob> {
  return pngOf(source, await draw(source, longMm));
}

function hasHoles({ canvas, ctx }: Drawn): boolean {
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
  return false;
}

/** PDF: страница ровно по размеру принта, прозрачный фон остаётся прозрачным. */
export async function renderPrintPdf(
  source: Blob,
  longMm: number,
): Promise<Blob> {
  const drawn = await draw(source, longMm);
  const { PDFDocument } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  const image =
    source.type !== 'image/jpeg' && hasHoles(drawn)
      ? await doc.embedPng(await (await pngOf(source, drawn)).arrayBuffer())
      : await doc.embedJpg(
          await (await toBlob(drawn.canvas, 'image/jpeg', 1)).arrayBuffer(),
        );
  const { width, height } = drawn.canvas;
  const k = ((longMm / MM_PER_INCH) * PT_PER_INCH) / Math.max(width, height);
  const page = doc.addPage([width * k, height * k]);
  page.drawImage(image, { x: 0, y: 0, width: width * k, height: height * k });
  return new Blob([(await doc.save()) as BlobPart], {
    type: 'application/pdf',
  });
}
