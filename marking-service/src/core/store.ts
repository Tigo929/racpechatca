/**
 * Хранилище сервиса (SQLite, один файл).
 *
 * - catalog — справочник «артикул маркетплейса → GTIN» (из Нацкаталога);
 * - codes   — журнал кодов: какой код, к какому отправлению и позиции привязан,
 *             в каком он состоянии;
 * - events  — история действий по каждому коду (кто, что, когда, ответ системы).
 *
 * Отдельная база, а не таблицы CRM: так сервис можно унести в другой проект.
 */
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { CodeStatus } from './lifecycle.js';

export interface CatalogEntry {
  offerId: string;
  gtin: string;
  name?: string | null;
  size?: string | null;
  color?: string | null;
  status?: string | null;
}

export interface CodeRecord {
  cis: string;
  full: string;
  gtin: string;
  status: CodeStatus;
  shipmentId: string | null;
  offerId: string | null;
  sku: string | null;
  itemIndex: number | null;
  updatedAt: string;
  /** Заказ СУЗ, из которого код (свой код). Пусто — код снят с заготовки. */
  emissionOrderId?: string | null;
}

export class Store {
  readonly db: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS catalog (
        offer_id   TEXT PRIMARY KEY,
        gtin       TEXT NOT NULL,
        name       TEXT,
        size       TEXT,
        color      TEXT,
        status     TEXT,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS catalog_gtin ON catalog(gtin);
      CREATE TABLE IF NOT EXISTS codes (
        cis         TEXT PRIMARY KEY,
        full_code   TEXT NOT NULL,
        gtin        TEXT NOT NULL,
        status      TEXT NOT NULL,
        shipment_id TEXT,
        offer_id    TEXT,
        sku         TEXT,
        item_index  INTEGER,
        updated_at  TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS codes_shipment ON codes(shipment_id);
      CREATE TABLE IF NOT EXISTS events (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        cis        TEXT,
        shipment_id TEXT,
        type       TEXT NOT NULL,
        ok         INTEGER NOT NULL,
        details    TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS events_cis ON events(cis);
      CREATE INDEX IF NOT EXISTS events_shipment ON events(shipment_id);
      CREATE TABLE IF NOT EXISTS emission_orders (
        order_id   TEXT PRIMARY KEY,
        gtin       TEXT NOT NULL,
        quantity   INTEGER NOT NULL,
        received   INTEGER NOT NULL DEFAULT 0,
        status     TEXT NOT NULL,
        error      TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sign_jobs (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        mode       TEXT NOT NULL,
        purpose    TEXT NOT NULL,
        data       TEXT NOT NULL,
        status     TEXT NOT NULL,
        signature  TEXT,
        error      TEXT,
        created_at TEXT NOT NULL,
        taken_at   TEXT,
        done_at    TEXT
      );
      CREATE TABLE IF NOT EXISTS kv (
        key        TEXT PRIMARY KEY,
        value      TEXT NOT NULL,
        expires_at TEXT
      );
    `);
    // Колонка заказа СУЗ у кода (добавлена на этапе 2).
    const cols = (this.db.prepare('PRAGMA table_info(codes)').all() as { name: string }[]).map((c) => c.name);
    if (!cols.includes('emission_order_id')) this.db.exec('ALTER TABLE codes ADD COLUMN emission_order_id TEXT');
  }

  // ---------- ключ-значение (токены) ----------

  kvGet(key: string): string | null {
    const row = this.db.prepare('SELECT value, expires_at FROM kv WHERE key = ?').get(key) as
      | { value: string; expires_at: string | null }
      | undefined;
    if (!row) return null;
    if (row.expires_at && row.expires_at < new Date().toISOString()) return null;
    return row.value;
  }

  kvSet(key: string, value: string, ttlMs?: number): void {
    const exp = ttlMs ? new Date(Date.now() + ttlMs).toISOString() : null;
    this.db
      .prepare('INSERT INTO kv (key, value, expires_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at')
      .run(key, value, exp);
  }

  // ---------- заказы кодов в СУЗ ----------

  saveEmissionOrder(o: { orderId: string; gtin: string; quantity: number; status: string; received?: number; error?: string | null }): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO emission_orders (order_id, gtin, quantity, received, status, error, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(order_id) DO UPDATE SET received = excluded.received, status = excluded.status,
           error = excluded.error, updated_at = excluded.updated_at`,
      )
      .run(o.orderId, o.gtin, o.quantity, o.received ?? 0, o.status, o.error ?? null, now, now);
  }

  emissionOrders(limit = 50): Record<string, unknown>[] {
    return this.db.prepare('SELECT * FROM emission_orders ORDER BY created_at DESC LIMIT ?').all(limit);
  }

  /** Свободные (ни к чему не привязанные) коды под GTIN — пул на будущие заказы. */
  freeCodes(gtin: string, limit: number): CodeRecord[] {
    return (
      this.db
        .prepare(
          `SELECT * FROM codes WHERE gtin = ? AND shipment_id IS NULL AND status IN ('ORDERED','PRINTED')
           ORDER BY updated_at LIMIT ?`,
        )
        .all(gtin, limit) as Record<string, string | number | null>[]
    ).map(rowToCode);
  }

  setEmissionOrderOfCode(cis: string, orderId: string): void {
    this.db.prepare('UPDATE codes SET emission_order_id = ? WHERE cis = ?').run(orderId, cis);
  }

  // ---------- очередь подписи ----------

  addSignJob(mode: string, purpose: string, data: string): number {
    const r = this.db
      .prepare("INSERT INTO sign_jobs (mode, purpose, data, status, created_at) VALUES (?, ?, ?, 'NEW', ?)")
      .run(mode, purpose, data, new Date().toISOString());
    return Number(r.lastInsertRowid);
  }

  /** Взять следующее задание (помощник подписи). Задания старше 2 минут считаются брошенными и выдаются снова. */
  takeSignJob(): { id: number; mode: string; purpose: string; data: string } | null {
    const stale = new Date(Date.now() - 120_000).toISOString();
    const row = this.db
      .prepare(
        `SELECT id, mode, purpose, data FROM sign_jobs
         WHERE status = 'NEW' OR (status = 'TAKEN' AND taken_at < ?) ORDER BY id LIMIT 1`,
      )
      .get(stale) as { id: number; mode: string; purpose: string; data: string } | undefined;
    if (!row) return null;
    this.db.prepare("UPDATE sign_jobs SET status = 'TAKEN', taken_at = ? WHERE id = ?").run(new Date().toISOString(), row.id);
    return row;
  }

  finishSignJob(id: number, result: { signature?: string; error?: string }): void {
    this.db
      .prepare('UPDATE sign_jobs SET status = ?, signature = ?, error = ?, done_at = ? WHERE id = ?')
      .run(result.signature ? 'DONE' : 'FAILED', result.signature ?? null, result.error ?? null, new Date().toISOString(), id);
  }

  signJob(id: number): { status: string; signature: string | null; error: string | null } | null {
    return (
      (this.db.prepare('SELECT status, signature, error FROM sign_jobs WHERE id = ?').get(id) as
        | { status: string; signature: string | null; error: string | null }
        | undefined) ?? null
    );
  }

  // ---------- справочник ----------

  upsertCatalog(entries: CatalogEntry[]): number {
    const now = new Date().toISOString();
    const stmt = this.db.prepare(`
      INSERT INTO catalog (offer_id, gtin, name, size, color, status, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(offer_id) DO UPDATE SET
        gtin = excluded.gtin, name = excluded.name, size = excluded.size,
        color = excluded.color, status = excluded.status, updated_at = excluded.updated_at
    `);
    this.db.exec('BEGIN');
    try {
      for (const e of entries) {
        stmt.run(e.offerId, e.gtin, e.name ?? null, e.size ?? null, e.color ?? null, e.status ?? null, now);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return entries.length;
  }

  gtinFor(offerId: string): CatalogEntry | null {
    const row = this.db
      .prepare('SELECT offer_id, gtin, name, size, color, status FROM catalog WHERE offer_id = ?')
      .get(offerId) as Record<string, string | null> | undefined;
    return row ? rowToCatalog(row) : null;
  }

  offersForGtin(gtin: string): CatalogEntry[] {
    return (
      this.db
        .prepare('SELECT offer_id, gtin, name, size, color, status FROM catalog WHERE gtin = ?')
        .all(gtin) as Record<string, string | null>[]
    ).map(rowToCatalog);
  }

  catalogSize(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS n FROM catalog').get() as { n: number };
    return row.n;
  }

  // ---------- журнал кодов ----------

  getCode(cis: string): CodeRecord | null {
    const row = this.db.prepare('SELECT * FROM codes WHERE cis = ?').get(cis) as
      | Record<string, string | number | null>
      | undefined;
    return row ? rowToCode(row) : null;
  }

  codesForShipment(shipmentId: string): CodeRecord[] {
    return (
      this.db
        .prepare('SELECT * FROM codes WHERE shipment_id = ? ORDER BY item_index')
        .all(shipmentId) as Record<string, string | number | null>[]
    ).map(rowToCode);
  }

  saveCode(rec: Omit<CodeRecord, 'updatedAt'>): CodeRecord {
    const updatedAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO codes (cis, full_code, gtin, status, shipment_id, offer_id, sku, item_index, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(cis) DO UPDATE SET
           full_code = excluded.full_code, status = excluded.status,
           shipment_id = excluded.shipment_id, offer_id = excluded.offer_id,
           sku = excluded.sku, item_index = excluded.item_index, updated_at = excluded.updated_at`,
      )
      .run(rec.cis, rec.full, rec.gtin, rec.status, rec.shipmentId, rec.offerId, rec.sku, rec.itemIndex, updatedAt);
    return { ...rec, updatedAt };
  }

  /** Забыть код (скан кода заготовки, который ошибочно привязали). */
  releaseCode(cis: string): void {
    this.db.prepare('DELETE FROM codes WHERE cis = ?').run(cis);
  }

  /** Вернуть свой (заказанный в СУЗ) код в пул: он остаётся нашим, просто ни к чему не привязан. */
  detachCode(cis: string): void {
    this.db
      .prepare('UPDATE codes SET shipment_id = NULL, offer_id = NULL, sku = NULL, item_index = NULL, updated_at = ? WHERE cis = ?')
      .run(new Date().toISOString(), cis);
  }

  // ---------- история ----------

  logEvent(e: { cis?: string | null; shipmentId?: string | null; type: string; ok: boolean; details?: unknown }): void {
    this.db
      .prepare('INSERT INTO events (cis, shipment_id, type, ok, details, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(
        e.cis ?? null,
        e.shipmentId ?? null,
        e.type,
        e.ok ? 1 : 0,
        e.details === undefined ? null : JSON.stringify(e.details),
        new Date().toISOString(),
      );
  }

  eventsFor(filter: { cis?: string; shipmentId?: string; limit?: number }): Record<string, unknown>[] {
    const limit = filter.limit ?? 50;
    if (filter.cis) {
      return this.db.prepare('SELECT * FROM events WHERE cis = ? ORDER BY id DESC LIMIT ?').all(filter.cis, limit);
    }
    if (filter.shipmentId) {
      return this.db
        .prepare('SELECT * FROM events WHERE shipment_id = ? ORDER BY id DESC LIMIT ?')
        .all(filter.shipmentId, limit);
    }
    return this.db.prepare('SELECT * FROM events ORDER BY id DESC LIMIT ?').all(limit);
  }
}

function rowToCatalog(row: Record<string, string | null>): CatalogEntry {
  return {
    offerId: row.offer_id as string,
    gtin: row.gtin as string,
    name: row.name,
    size: row.size,
    color: row.color,
    status: row.status,
  };
}

function rowToCode(row: Record<string, string | number | null>): CodeRecord {
  return {
    cis: row.cis as string,
    full: row.full_code as string,
    gtin: row.gtin as string,
    status: row.status as CodeStatus,
    shipmentId: (row.shipment_id as string | null) ?? null,
    offerId: (row.offer_id as string | null) ?? null,
    sku: (row.sku as string | null) ?? null,
    itemIndex: (row.item_index as number | null) ?? null,
    updatedAt: row.updated_at as string,
    emissionOrderId: (row.emission_order_id as string | null) ?? null,
  };
}
