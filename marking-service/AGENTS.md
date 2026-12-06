# marking-service — инструкция для агента

Отдельный переносимый сервис маркировки «Честный знак» для FBS-заказов
маркетплейсов. Не зависит от CRM: своя база (SQLite), свои настройки (.env),
три способа подключения — REST, MCP, готовая страница сканера.

## Что делает (этап 1 — готово)

1. **Справочник «артикул → GTIN»** из Национального каталога
   (`npm run import-catalog -- "<Полный отчет.xlsx>"` или таблица Артикул/GTIN).
2. **Очередь**: отправления своих складов в статусе «ожидает сборки»; по каждой
   единице товара — какой GTIN нужен и привязан ли код.
3. **Проверка скана** (главная защита): код ЧЗ с футболки сверяется с GTIN
   карточки этой позиции. Отказ на чужой GTIN, на штрихкод Ozon вместо кода ЧЗ,
   на повторное использование кода, на отгруженный/списанный код.
4. **Передача кодов в Ozon** (`create-or-get → set → status`). Выключено, пока
   `OZON_WRITE_ENABLED=false`: тогда выполняется только проверка (dry-run).
5. **Журнал**: каждый скан, привязка, передача — с результатом.

## Этапы дальше (разъёмы уже заложены)

- `adapters/marking/` — Честный знак: заказ кодов в СУЗ, отчёт о нанесении,
  ввод в оборот (LP_INTRODUCE_GOODS), вывод «дистанционная продажа», возврат.
- `adapters/signer/` — подпись УКЭП через «помощника подписи» на ПК склада
  (ключ не покидает ПК; сотрудник по МЧД).
- Сверки, оповещения, отчёт по операциям подрядчика.

## Архитектура

```
src/
  config.ts              — все настройки из env (zod). В коде нет ИНН/складов/ключей.
  container.ts           — сборка: какие адаптеры подключены. Новый маркетплейс — здесь.
  core/
    datamatrix.ts        — разбор кода GS1 Data Matrix (GS, без GS, <GS>, \x1d)
    verify.ts            — правило «можно ли этот код в эту позицию» (чистая функция)
    lifecycle.ts         — статусы кода и разрешённые переходы
    store.ts             — SQLite: catalog, codes, events
    catalog-import.ts    — импорт справочника из xlsx/csv
  adapters/
    marketplace/types.ts — разъём MarketplacePort
    marketplace/ozon.ts  — Ozon Seller API (v4 list, v3 get, v5/v6 exemplar)
    marking/types.ts     — разъём MarkingSystemPort (Честный знак)
    signer/types.ts      — разъём SignerPort (УКЭП)
  app/marking-service.ts — сценарии: queue, scan, unbind, attach, lookup, codeInfo
  http/                  — REST + страница сканера (ui/station.html)
  mcp/main.ts            — MCP-сервер (stdio), те же сценарии как инструменты
  cli/import-catalog.ts  — загрузка справочника
test/                    — node:test, без сети (подменённый fetch)
```

Правила: ядро (`core/`, `app/`) знает только интерфейсы разъёмов. Новый
маркетплейс — новый файл в `adapters/marketplace/` + ветка в `container.ts`.

## Как подключить в другой проект

1. Скопировать папку `marking-service/`.
2. `npm install && npm run build`.
3. `cp .env.example .env`, заполнить: ключи маркетплейса, `OZON_WAREHOUSE_IDS`
   (только склады своего производства), `MARKING_API_TOKEN`.
4. Загрузить справочник: `npm run import-catalog -- "<файл>"`.
5. Запуск HTTP: `npm start` (порт `MARKING_HTTP_PORT`, по умолчанию 8790).
   Или Docker: `docker build -t marking-service . && docker run --env-file .env -p 8790:8790 -v marking-data:/app/data marking-service`.
6. MCP (Claude Code / Desktop), в `.mcp.json`:
   ```json
   { "mcpServers": { "marking": {
       "command": "node",
       "args": ["--env-file-if-exists=<путь>/marking-service/.env", "--no-warnings=ExperimentalWarning",
                "<путь>/marking-service/dist/mcp/main.js"] } } }
   ```
   Инструменты: `marking_status`, `marking_queue`, `marking_shipment`,
   `marking_check_scan`, `marking_attach`, `marking_lookup`,
   `marking_code_info`, `marking_import_catalog`.

## Как добавить вкладку «Маркировка» в админку

Вариант А (быстро): вкладка с `<iframe src="https://<адрес сервиса>/">` —
страница сканера уже готова. Сервис отдаёт её на `/`.

Вариант Б (родная вкладка): дергать REST:

| Метод | Путь | Тело |
|---|---|---|
| GET | `/health` | — |
| GET | `/api/queue` | — |
| GET | `/api/shipments/:id` | — |
| POST | `/api/shipments/:id/scan` | `{ itemIndex, raw }` |
| POST | `/api/shipments/:id/unbind` | `{ itemIndex }` |
| POST | `/api/shipments/:id/attach` | — |
| GET | `/api/catalog/:offerIdOrGtin` | — |
| POST | `/api/code-info` | `{ raw }` |

Заголовок `Authorization: Bearer <MARKING_API_TOKEN>`, если токен задан.

## Важно для автосборки

Если в проекте есть автоматическая сборка отправлений (например,
`crm-new/src/marketplace/ozon-autoship.service.ts`), то для складов из
`OZON_WAREHOUSE_IDS` сборку нужно делать **после** `attach`, когда Ozon начнёт
требовать код (`requirements.products_requiring_mandatory_mark`). Иначе Ozon
не даст собрать отправление без кода.

## Тесты

`npm test` — 19 тестов: разбор кода, защита от чужого кода, повторное
использование, сценарий скан → передача, адаптер Ozon (dry-run, фильтр складов,
порядок create-or-get → set → status).
