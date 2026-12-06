/**
 * Импорт справочника «артикул → GTIN».
 *
 * Источник — выгрузка Национального каталога «Полный отчет» (xlsx):
 * в колонке «Полное наименование товара» карточки, созданные под маркетплейс,
 * содержат артикул: «Футболка, цвет белый, артикул ПАПА-white-S, размер S».
 * Отсюда и берём связь. Старые карточки без артикула пропускаем — к
 * отправлениям их не привязать.
 *
 * Также поддержан простой CSV/таблица из двух колонок: артикул; GTIN.
 */
import ExcelJS from 'exceljs';
import { readFileSync } from 'node:fs';
import { toGtin14 } from './datamatrix.js';
import type { CatalogEntry } from './store.js';

const NAME_RE = /артикул\s+(.+?),\s*размер\s+(.+)$/i;
const COLOR_RE = /цвет\s+([^,]+)/i;

export function entryFromName(gtin: string, name: string, status?: string | null): CatalogEntry | null {
  const m = NAME_RE.exec(name);
  if (!m) return null;
  return {
    offerId: m[1]!.trim(),
    gtin: toGtin14(gtin),
    name,
    size: m[2]!.trim(),
    color: COLOR_RE.exec(name)?.[1]?.trim() ?? null,
    status: status ?? null,
  };
}

export interface ImportResult {
  entries: CatalogEntry[];
  skipped: number;
  duplicates: string[];
}

function cellText(v: ExcelJS.CellValue): string {
  if (v == null) return '';
  if (typeof v === 'object' && 'text' in v) return String((v as { text: unknown }).text);
  if (typeof v === 'object' && 'result' in v) return String((v as { result: unknown }).result);
  return String(v);
}

/** Разобрать «Полный отчет» Нацкаталога. */
export async function importNationalCatalogXlsx(path: string): Promise<ImportResult> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(path);
  const ws = wb.worksheets[0];
  if (!ws) throw new Error('В файле нет листов');

  // Ищем строку заголовков: в ней есть «GTIN» и «Полное наименование товара».
  // Либо «Полный отчет» (GTIN + полное наименование с артикулом),
  // либо готовая таблица (Артикул + GTIN).
  let headerRow = 0;
  let gtinCol = 0;
  let nameCol = 0;
  let offerCol = 0;
  let statusCol = 0;
  ws.eachRow((row, n) => {
    if (headerRow) return;
    row.eachCell((cell, c) => {
      const t = cellText(cell.value).trim().toLowerCase();
      if (t === 'gtin' || t.startsWith('gtin ')) gtinCol = c;
      if (t.startsWith('полное наименование') || t.startsWith('название в нацкаталоге')) nameCol = c;
      if (t.startsWith('артикул')) offerCol = c;
      if (t === 'статус в каталоге') statusCol = c;
    });
    if (gtinCol && (nameCol || offerCol)) headerRow = n;
  });
  if (!headerRow) throw new Error('Не нашёл колонки «GTIN» и «Полное наименование товара» (или «Артикул»)');

  const byOffer = new Map<string, CatalogEntry>();
  const duplicates: string[] = [];
  let skipped = 0;
  ws.eachRow((row, n) => {
    if (n <= headerRow) return;
    const gtin = cellText(row.getCell(gtinCol).value).trim();
    const name = nameCol ? cellText(row.getCell(nameCol).value).trim() : '';
    if (!gtin) return;
    let entry = name ? entryFromName(gtin, name, statusCol ? cellText(row.getCell(statusCol).value) : null) : null;
    if (!entry && offerCol) {
      const offer = cellText(row.getCell(offerCol).value).trim();
      if (offer) entry = { offerId: offer, gtin: toGtin14(gtin), name: name || null };
    }
    if (!entry) {
      skipped++;
      return;
    }
    if (byOffer.has(entry.offerId)) duplicates.push(entry.offerId);
    byOffer.set(entry.offerId, entry);
  });
  return { entries: [...byOffer.values()], skipped, duplicates };
}

/** Простая таблица «артикул;GTIN» (разделитель ; , или табуляция). */
export function importSimpleCsv(path: string): ImportResult {
  const lines = readFileSync(path, 'utf8').split(/\r?\n/);
  const byOffer = new Map<string, CatalogEntry>();
  const duplicates: string[] = [];
  let skipped = 0;
  for (const line of lines) {
    const [offer, gtin] = line.split(/[;,\t]/).map((s) => s?.trim());
    if (!offer || !gtin || !/^\d{8,14}$/.test(gtin)) {
      if (line.trim()) skipped++;
      continue;
    }
    if (byOffer.has(offer)) duplicates.push(offer);
    byOffer.set(offer, { offerId: offer, gtin: toGtin14(gtin) });
  }
  return { entries: [...byOffer.values()], skipped, duplicates };
}
