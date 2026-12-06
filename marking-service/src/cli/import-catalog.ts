/**
 * Загрузка справочника «артикул → GTIN» из командной строки:
 *   npm run import-catalog -- "C:\path\Полный отчет.xlsx"
 * Нужен только MARKING_DB_PATH (ключи маркетплейса не требуются).
 */
import { loadConfig } from '../config.js';
import { Store } from '../core/store.js';
import { importNationalCatalogXlsx, importSimpleCsv } from '../core/catalog-import.js';

const path = process.argv[2];
if (!path) {
  console.error('Укажите файл: npm run import-catalog -- "<путь к Полный отчет.xlsx>"');
  process.exit(1);
}
const config = loadConfig();
const store = new Store(config.MARKING_DB_PATH);
const r = path.toLowerCase().endsWith('.xlsx') ? await importNationalCatalogXlsx(path) : importSimpleCsv(path);
const saved = store.upsertCatalog(r.entries);
console.log(`Загружено артикулов: ${saved}. Пропущено строк без артикула: ${r.skipped}.`);
if (r.duplicates.length) console.log(`Повторы артикулов (взят последний): ${r.duplicates.join(', ')}`);
console.log(`Всего в справочнике: ${store.catalogSize()}`);
