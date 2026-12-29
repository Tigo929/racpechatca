import sharp from 'sharp';
import type { ApprovalStorageService } from 'src/approval/approval-storage.service';
import { decodeOriginalName } from 'src/utils/original-name';
import { cm, type ProductionPrint } from './production-order';

/**
 * Принт для портала исполнителя: одно описание и один PNG и для заявок «Тз»,
 * и для заказов с маркетплейса.
 */

const MM_PER_INCH = 25.4;

type PrintStorage = Pick<ApprovalStorageService, 'readPrintSource'>;

/** Запись в списке файлов. null — файла принта на диске нет. */
export async function describePrint(
  storage: PrintStorage,
  print: ProductionPrint,
  file: { id: string; url: string },
) {
  const source = await storage
    .readPrintSource(print.state.printFile)
    .catch(() => null);
  if (!source) return null;
  const meta = await sharp(source.buffer).metadata();
  const turned = (meta.orientation ?? 1) >= 5;
  return {
    id: file.id,
    type: 'print',
    content_type: 'image/png',
    item_id: print.itemId,
    side: print.side,
    width_cm: cm(print.state.widthMm),
    height_cm: cm(print.state.heightMm),
    width_px: turned ? meta.height : meta.width,
    height_px: turned ? meta.width : meta.height,
    // false — исходника нет, отдаём сжатую копию из CRM.
    original: source.original,
    transparent_background: await hasTransparency(source.buffer),
    original_name: print.state.printOriginalName
      ? decodeOriginalName(print.state.printOriginalName)
      : null,
    url: file.url,
  };
}

/**
 * PNG для печати. Загруженный PNG уходит байт в байт, остальное сохраняем
 * без потерь и подписываем плотностью, чтобы файл открылся в размере печати.
 */
export async function readPrintPng(
  storage: PrintStorage,
  { state }: ProductionPrint,
): Promise<Buffer> {
  const { buffer } = await storage.readPrintSource(state.printFile);
  const {
    format,
    orientation,
    width = 0,
    height = 0,
  } = await sharp(buffer).metadata();
  const turned = (orientation ?? 1) >= 5;
  if (format === 'png' && (orientation ?? 1) === 1) return buffer;
  const density = Math.round(
    ((turned ? height : width) / state.widthMm) * MM_PER_INCH,
  );
  return sharp(buffer)
    .rotate()
    .keepIccProfile()
    .withMetadata({ density })
    .png()
    .toBuffer();
}

/** Есть ли у принта прозрачный фон на самом деле, а не только альфа-канал. */
async function hasTransparency(buffer: Buffer): Promise<boolean> {
  const { hasAlpha } = await sharp(buffer).metadata();
  return Boolean(hasAlpha) && !(await sharp(buffer).stats()).isOpaque;
}
