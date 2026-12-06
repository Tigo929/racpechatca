/**
 * MCP-сервер маркировки (stdio). Те же сценарии, что у REST и станции упаковки,
 * — как инструменты для любого агента (Claude Code, Claude Desktop и т. п.).
 *
 * Подключение (пример для .mcp.json):
 *   { "mcpServers": { "marking": { "command": "node",
 *       "args": ["--no-warnings=ExperimentalWarning", "<путь>/marking-service/dist/mcp/main.js"],
 *       "env": { "...": "те же переменные, что в .env" } } } }
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { buildContainer } from '../container.js';
import { importNationalCatalogXlsx, importSimpleCsv } from '../core/catalog-import.js';

const c = buildContainer();
const server = new McpServer({ name: 'marking', version: '0.1.0' });

const json = (data: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }] });

server.tool(
  'marking_status',
  'Состояние сервиса: режим, включена ли запись в маркетплейс, склады, размер справочника GTIN.',
  {},
  async () =>
    json({
      mode: c.config.MARKING_MODE,
      ozonWrite: c.config.OZON_WRITE_ENABLED,
      warehouses: c.config.OZON_WAREHOUSE_IDS,
      catalog: c.store.catalogSize(),
    }),
);

server.tool(
  'marking_queue',
  'Отправления своих складов, ждущие сборки: по каждой футболке — какой GTIN нужен и привязан ли код.',
  {},
  async () => json(await c.service.queue()),
);

server.tool(
  'marking_shipment',
  'Одно отправление: позиции, нужные GTIN, привязанные коды.',
  { shipmentId: z.string() },
  async ({ shipmentId }) => json(await c.service.shipment(shipmentId)),
);

server.tool(
  'marking_check_scan',
  'Проверить код маркировки для позиции отправления и привязать его, если подходит. Отказывает на чужой GTIN и повторное использование.',
  { shipmentId: z.string(), itemIndex: z.number().int().min(0), raw: z.string() },
  async ({ shipmentId, itemIndex, raw }) => json(await c.service.scan(shipmentId, itemIndex, raw)),
);

server.tool(
  'marking_attach',
  'Передать коды отправления в маркетплейс. Пока OZON_WRITE_ENABLED=false — только проверка (dry-run), в кабинете ничего не меняется.',
  { shipmentId: z.string() },
  async ({ shipmentId }) => json(await c.service.attach(shipmentId)),
);

server.tool(
  'marking_request_codes',
  'Этап 2: закрепить за каждой футболкой отправления свой код Честного знака — из запаса или заказать в СУЗ (нужна подпись: помощник на ПК склада). После — печать этикеток.',
  { shipmentId: z.string() },
  async ({ shipmentId }) => json(await c.service.requestCodes(shipmentId)),
);

server.tool(
  'marking_labels',
  'Данные этикеток отправления (свои коды по позициям) и адрес страницы печати. Без отметки «напечатано».',
  { shipmentId: z.string() },
  async ({ shipmentId }) =>
    json({
      printUrl: `http://localhost:${c.config.MARKING_HTTP_PORT}/labels/${encodeURIComponent(shipmentId)}`,
      labels: await c.service.labels(shipmentId, false),
    }),
);

server.tool(
  'marking_emission_orders',
  'Последние заказы кодов в СУЗ: GTIN, количество, сколько получено, статус, ошибка.',
  {},
  async () => json(c.store.emissionOrders()),
);

server.tool(
  'marking_lookup',
  'Найти GTIN по артикулу маркетплейса (или артикулы по GTIN).',
  { query: z.string() },
  async ({ query }) => json(c.service.lookup(query)),
);

server.tool(
  'marking_code_info',
  'Разобрать код маркировки: GTIN, серийный номер, к какому артикулу подходит, история в журнале.',
  { raw: z.string() },
  async ({ raw }) => json(c.service.codeInfo(raw)),
);

server.tool(
  'marking_import_catalog',
  'Загрузить справочник «артикул → GTIN» из файла: «Полный отчет» Нацкаталога (.xlsx) или таблица артикул;GTIN (.csv).',
  { path: z.string() },
  async ({ path }) => {
    const r = path.toLowerCase().endsWith('.xlsx') ? await importNationalCatalogXlsx(path) : importSimpleCsv(path);
    const saved = c.store.upsertCatalog(r.entries);
    return json({ saved, skipped: r.skipped, duplicates: r.duplicates, total: c.store.catalogSize() });
  },
);

await server.connect(new StdioServerTransport());
