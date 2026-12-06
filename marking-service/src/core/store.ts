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
    `);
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

  releaseCode(cis: string): void {
    this.db.prepare('DELETE FROM codes WHERE cis = ?').run(cis);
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
  };
}
