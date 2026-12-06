/**
 * Адаптер Ozon Seller API (FBS).
 *
 * Методы (сверено с SDK и кабинетом 06.12.2026; при сомнениях —
 * https://docs.ozon.ru/api/seller/):
 *   POST /v4/posting/fbs/list                     — отправления, ждущие сборки (курсор)
 *   POST /v3/posting/fbs/get                      — одно отправление (+ requirements)
 *   POST /v5/fbs/posting/product/exemplar/validate — проверка кодов без записи
 *   POST /v6/fbs/posting/product/exemplar/create-or-get — экземпляры отправления
 *   POST /v6/fbs/posting/product/exemplar/set     — записать коды
 *   POST /v5/fbs/posting/product/exemplar/status  — результат проверки кодов
 *
 * В exemplar-методах поле product_id — это SKU товара Ozon.
 * Запись (create-or-get, set) выполняется только при OZON_WRITE_ENABLED=true;
 * иначе адаптер возвращает dryRun и ничего не меняет в кабинете.
 */
import type { AttachResult, MarketplacePort, MarkToAttach, Shipment, ShipmentUnit } from './types.js';

export interface OzonOptions {
  clientId: string;
  apiKey: string;
  baseUrl: string;
  warehouseIds: string[];
  writeEnabled: boolean;
  /** Для тестов: подмена fetch. */
  fetchImpl?: typeof fetch;
  /** Сколько ждать результата проверки кодов после set. */
  statusPollMs?: number;
  statusPollTries?: number;
}

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export class OzonAdapter implements MarketplacePort {
  readonly name = 'ozon';
  constructor(private readonly o: OzonOptions) {}

  private async call(path: string, body: Json): Promise<Json> {
    const f = this.o.fetchImpl ?? fetch;
    const res = await f(`${this.o.baseUrl}${path}`, {
      method: 'POST',
      headers: {
        'Client-Id': this.o.clientId,
        'Api-Key': this.o.apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    let json: Json = {};
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { raw: text };
    }
    if (!res.ok) {
      const msg = json.message ?? json.code ?? text;
      throw new Error(`Ozon ${res.status} ${path}: ${msg}`);
    }
    return json;
  }

  toShipment(p: Json): Shipment {
    const units: ShipmentUnit[] = [];
    let index = 0;
    for (const prod of (p.products ?? []) as Json[]) {
      const qty = Number(prod.quantity ?? 1);
      for (let i = 0; i < qty; i++) {
        units.push({ index: index++, sku: String(prod.sku), offerId: String(prod.offer_id), name: String(prod.name ?? '') });
      }
    }
    const req = (p.requirements ?? {}) as Json;
    return {
      id: String(p.posting_number),
      marketplace: 'ozon',
      warehouseId: String(p.delivery_method?.warehouse_id ?? ''),
      warehouseName: p.delivery_method?.warehouse,
      status: String(p.status ?? ''),
      shipBy: p.shipment_date,
      units,
      markRequiredSkus: ((req.products_requiring_mandatory_mark ?? []) as unknown[]).map(String),
    };
  }

  async listPending(): Promise<Shipment[]> {
    // v4: отправления в корне ответа, страницы — курсором (offset v4 игнорирует).
    const now = Date.now();
    const out: Shipment[] = [];
    let cursor = '';
    for (let page = 0; page < 50; page++) {
      const r = await this.call('/v4/posting/fbs/list', {
        dir: 'ASC',
        filter: {
          since: new Date(now - 30 * 86400_000).toISOString(),
          to: new Date(now).toISOString(),
          status: 'awaiting_packaging',
          ...(this.o.warehouseIds.length ? { warehouse_id: this.o.warehouseIds.map(Number) } : {}),
        },
        limit: 100,
        ...(cursor ? { cursor } : {}),
        with: { analytics_data: false, barcodes: false, financial_data: false, translit: false },
      });
      const postings = (r.postings ?? r.result?.postings ?? []) as Json[];
      out.push(...postings.map((p) => this.toShipment(p)));
      const next = String(r.cursor ?? '');
      if (!r.has_next || !next || next === cursor || postings.length === 0) break;
      cursor = next;
    }
    // v4 не всегда применяет фильтры статуса и склада — повторяем их у себя.
    // Чужие склады (Казань) этот сервис не трогает.
    return out.filter(
      (s) =>
        s.status === 'awaiting_packaging' &&
        (!this.o.warehouseIds.length || this.o.warehouseIds.includes(s.warehouseId)),
    );
  }

  async getShipment(id: string): Promise<Shipment | null> {
    const r = await this.call('/v3/posting/fbs/get', { posting_number: id, with: { product_exemplars: true } });
    return r.result ? this.toShipment(r.result) : null;
  }

  private groupBySku(marks: MarkToAttach[]): Map<string, string[]> {
    const m = new Map<string, string[]>();
    for (const x of marks) m.set(x.sku, [...(m.get(x.sku) ?? []), x.mark]);
    return m;
  }

  async validateMarks(shipmentId: string, marks: MarkToAttach[]): Promise<AttachResult> {
    const products = [...this.groupBySku(marks)].map(([sku, list]) => ({
      product_id: Number(sku),
      exemplars: list.map((mark) => ({ gtd: '', rnpt: '', marks: [{ mark, mark_type: 'mandatory_mark' }] })),
    }));
    const r = await this.call('/v5/fbs/posting/product/exemplar/validate', { posting_number: shipmentId, products });
    const errors: string[] = [];
    for (const p of (r.products ?? []) as Json[]) {
      if (p.error) errors.push(String(p.error));
      for (const e of (p.exemplars ?? []) as Json[]) {
        for (const err of (e.errors ?? []) as unknown[]) errors.push(String(err));
        for (const mk of (e.marks ?? []) as Json[]) for (const err of (mk.errors ?? []) as unknown[]) errors.push(String(err));
      }
    }
    return { ok: errors.length === 0, dryRun: false, errors, raw: r };
  }

  async attachMarks(shipmentId: string, marks: MarkToAttach[]): Promise<AttachResult> {
    if (!this.o.writeEnabled) {
      return { ok: true, dryRun: true, errors: [], status: 'write_disabled' };
    }
    // 1. Экземпляры отправления (Ozon выдаёт exemplar_id на каждую единицу).
    const cog = await this.call('/v6/fbs/posting/product/exemplar/create-or-get', { posting_number: shipmentId });
    const bySku = this.groupBySku(marks);
    const products = ((cog.products ?? []) as Json[]).map((p) => {
      const sku = String(p.product_id ?? p.sku);
      const queue = [...(bySku.get(sku) ?? [])];
      return {
        product_id: Number(sku),
        quantity: p.quantity,
        exemplars: ((p.exemplars ?? []) as Json[]).map((e) => ({
          exemplar_id: e.exemplar_id,
          gtd: '',
          is_gtd_absent: true,
          rnpt: '',
          is_rnpt_absent: true,
          marks: queue.length ? [{ mark: queue.shift(), mark_type: 'mandatory_mark' }] : [],
        })),
      };
    });
    // 2. Записываем коды.
    await this.call('/v6/fbs/posting/product/exemplar/set', {
      multi_box_qty: cog.multi_box_qty ?? 1,
      posting_number: shipmentId,
      products,
    });
    // 3. Ждём результат проверки (set асинхронный).
    const tries = this.o.statusPollTries ?? 10;
    const pause = this.o.statusPollMs ?? 1500;
    let last: Json = {};
    for (let i = 0; i < tries; i++) {
      last = await this.call('/v5/fbs/posting/product/exemplar/status', { posting_number: shipmentId });
      const status = String(last.status ?? '');
      if (status && !/process/i.test(status)) break;
      await new Promise((r) => setTimeout(r, pause));
    }
    const errors: string[] = [];
    for (const p of (last.products ?? []) as Json[]) {
      for (const e of (p.exemplars ?? []) as Json[]) {
        for (const mk of (e.marks ?? []) as Json[]) {
          if (mk.check_status && !/passed|valid|success/i.test(String(mk.check_status))) {
            errors.push(`${mk.mark ?? ''}: ${mk.check_status} ${(mk.error_codes ?? []).join(',')}`.trim());
          }
        }
      }
    }
    const status = String(last.status ?? 'unknown');
    return { ok: errors.length === 0 && !/fail|invalid/i.test(status), dryRun: false, status, errors, raw: last };
  }
}
