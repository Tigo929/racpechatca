/**
 * Сценарии сервиса — то, что делает человек на станции упаковки и агент через MCP.
 *
 *  queue()    — очередь: отправления своих складов, по каждой единице — какой
 *               GTIN нужен и привязан ли уже код;
 *  scan()     — проверить отсканированный код для позиции и привязать его;
 *  attach()   — когда все единицы отправления отсканированы — передать коды
 *               в маркетплейс (или показать, что ушло бы, если запись выключена);
 *  unbind()   — отвязать код от позиции (ошиблись, переклеили).
 *  requestCodes() — этап 2: закрепить за каждой футболкой свой код
 *               (из запаса или заказать в СУЗ) — потом печать этикеток;
 *  labels()   — данные для печати этикеток отправления.
 */
import type { MarketplacePort, Shipment } from '../adapters/marketplace/types.js';
import type { Store, CodeRecord, CatalogEntry } from '../core/store.js';
import { verifyScan, type VerifyResult } from '../core/verify.js';
import { parseCode } from '../core/datamatrix.js';
import type { LabelItem } from '../labels/label.js';

/** Источник новых кодов (СУЗ Честного знака). */
export interface CodeSource {
  orderCodes(gtin: string, quantity: number): Promise<{ orderId: string }>;
  waitAndFetch(orderId: string, gtin: string, quantity: number): Promise<string[]>;
}

/** Статусы, при которых код уже «на футболке» и сверен сканером. */
const SCANNED_STATES = ['SCANNED', 'INTRODUCED', 'ATTACHED'];

export interface QueueUnit {
  index: number;
  sku: string;
  offerId: string;
  name: string;
  expectedGtin: string | null;
  catalog: CatalogEntry | null;
  code: CodeRecord | null;
}

export interface QueueShipment {
  id: string;
  /** Маркетплейс отправления (ozon, …). */
  marketplace: string;
  warehouseId: string;
  warehouseName?: string;
  shipBy?: string;
  markRequired: boolean;
  units: QueueUnit[];
  /** Все единицы отсканированы и подходят. */
  readyToAttach: boolean;
  /** Коды уже переданы в маркетплейс. */
  attached: boolean;
  /** Есть единицы без GTIN в справочнике — заказ нельзя маркировать. */
  missingGtin: string[];
}

export class MarkingService {
  constructor(
    private readonly store: Store,
    private readonly marketplace: MarketplacePort,
    private readonly codeSource: CodeSource | null = null,
    /** Сколько кодов заказывать сверх нужного — запас на брак этикетки. */
    private readonly orderExtra = 0,
  ) {}

  private decorate(s: Shipment): QueueShipment {
    const codes = this.store.codesForShipment(s.id);
    const units: QueueUnit[] = s.units.map((u) => {
      const catalog = this.store.gtinFor(u.offerId);
      return {
        ...u,
        expectedGtin: catalog?.gtin ?? null,
        catalog,
        code: codes.find((c) => c.itemIndex === u.index) ?? null,
      };
    });
    const missingGtin = units.filter((u) => !u.expectedGtin).map((u) => u.offerId);
    const scanned = units.every((u) => u.code && SCANNED_STATES.includes(u.code.status));
    return {
      id: s.id,
      marketplace: s.marketplace,
      warehouseId: s.warehouseId,
      warehouseName: s.warehouseName,
      shipBy: s.shipBy,
      markRequired: s.markRequiredSkus.length > 0,
      units,
      readyToAttach: units.length > 0 && scanned && missingGtin.length === 0,
      attached: units.length > 0 && units.every((u) => u.code?.status === 'ATTACHED'),
      missingGtin,
    };
  }

  async queue(): Promise<QueueShipment[]> {
    const list = await this.marketplace.listPending();
    return list.map((s) => this.decorate(s));
  }

  async shipment(id: string): Promise<QueueShipment | null> {
    const s = await this.marketplace.getShipment(id);
    return s ? this.decorate(s) : null;
  }

  /** Проверить скан и, если всё в порядке, привязать код к единице отправления. */
  async scan(shipmentId: string, itemIndex: number, raw: string): Promise<VerifyResult & { shipment?: QueueShipment }> {
    const s = await this.marketplace.getShipment(shipmentId);
    if (!s) return { ok: false, error: 'NOT_GS1', message: `Отправление ${shipmentId} не найдено.` } as VerifyResult;
    const unit = s.units.find((u) => u.index === itemIndex);
    if (!unit) return { ok: false, error: 'NOT_GS1', message: `В отправлении нет позиции №${itemIndex + 1}.` } as VerifyResult;

    const parsed = parseCode(raw);
    const known = parsed.ok ? this.store.getCode(parsed.code.cis) : null;
    const slot = this.store.codesForShipment(shipmentId).find((c) => c.itemIndex === itemIndex) ?? null;
    // Напечатанный для этой футболки свой код, ещё не сверенный сканером.
    const reserved = slot && slot.emissionOrderId && !SCANNED_STATES.includes(slot.status) ? slot : null;
    const result = verifyScan({
      raw,
      shipmentId,
      itemIndex,
      offerId: unit.offerId,
      expected: this.store.gtinFor(unit.offerId),
      known,
      reserved,
    });

    this.store.logEvent({
      cis: result.code?.cis ?? null,
      shipmentId,
      type: 'SCAN',
      ok: result.ok,
      details: { itemIndex, offerId: unit.offerId, error: result.ok ? undefined : result.error },
    });
    if (!result.ok) return { ...result, shipment: this.decorate(s) };

    // На этой позиции уже был другой код — снимаем его (переклеили наклейку).
    if (slot && slot.cis !== result.code.cis) this.freeSlot(slot, 'replaced');
    this.store.saveCode({
      cis: result.code.cis,
      full: result.code.full,
      gtin: result.code.gtin,
      status: 'SCANNED',
      shipmentId,
      offerId: unit.offerId,
      sku: unit.sku,
      itemIndex,
    });
    return { ...result, shipment: this.decorate(s) };
  }

  /** Освободить позицию: свой код — обратно в запас, код заготовки — забыть. */
  private freeSlot(c: CodeRecord, reason: string): void {
    if (c.emissionOrderId) {
      this.store.detachCode(c.cis);
      this.store.saveCode({ ...c, shipmentId: null, offerId: null, sku: null, itemIndex: null, status: 'PRINTED' });
    } else {
      this.store.releaseCode(c.cis);
    }
    this.store.logEvent({ cis: c.cis, shipmentId: c.shipmentId, type: 'UNBIND', ok: true, details: { reason, itemIndex: c.itemIndex } });
  }

  unbind(shipmentId: string, itemIndex: number): boolean {
    const c = this.store.codesForShipment(shipmentId).find((x) => x.itemIndex === itemIndex);
    if (!c || c.status === 'ATTACHED' || c.status === 'SHIPPED') return false;
    this.freeSlot(c, 'manual');
    return true;
  }

  /**
   * Этап 2. Закрепить за каждой футболкой отправления свой код:
   * сначала из запаса (свободные коды нужного GTIN), недостающее — заказать в СУЗ.
   * Повторный вызов ничего не дублирует: позиции с кодом пропускаются.
   */
  async requestCodes(shipmentId: string) {
    if (!this.codeSource) {
      return { ok: false, message: 'Заказ кодов выключен: MARKING_MODE=off или не заданы настройки Честного знака.' };
    }
    const q = await this.shipment(shipmentId);
    if (!q) return { ok: false, message: `Отправление ${shipmentId} не найдено.` };
    if (q.missingGtin.length) {
      return { ok: false, message: `Нет GTIN в справочнике для: ${q.missingGtin.join(', ')}. Коды заказать нельзя.`, shipment: q };
    }
    const need = q.units.filter((u) => !u.code);
    const byGtin = new Map<string, typeof need>();
    for (const u of need) byGtin.set(u.expectedGtin!, [...(byGtin.get(u.expectedGtin!) ?? []), u]);

    const ordered: { gtin: string; orderId: string; count: number }[] = [];
    for (const [gtin, units] of byGtin) {
      let pool = this.store.freeCodes(gtin, units.length);
      if (pool.length < units.length) {
        const qty = units.length - pool.length + this.orderExtra;
        const { orderId } = await this.codeSource.orderCodes(gtin, qty);
        this.store.saveEmissionOrder({ orderId, gtin, quantity: qty, status: 'CREATED' });
        this.store.logEvent({ shipmentId, type: 'ORDER_CODES', ok: true, details: { gtin, qty, orderId } });
        let codes: string[];
        try {
          codes = await this.codeSource.waitAndFetch(orderId, gtin, qty);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          this.store.saveEmissionOrder({ orderId, gtin, quantity: qty, status: 'FAILED', error: msg });
          this.store.logEvent({ shipmentId, type: 'ORDER_CODES', ok: false, details: { gtin, orderId, error: msg } });
          return { ok: false, message: `Честный знак не выдал коды: ${msg}`, shipment: await this.shipment(shipmentId) };
        }
        for (const raw of codes) {
          const p = parseCode(raw);
          if (!p.ok || p.code.gtin !== gtin) continue;
          this.store.saveCode({ cis: p.code.cis, full: p.code.full, gtin, status: 'ORDERED', shipmentId: null, offerId: null, sku: null, itemIndex: null });
          this.store.setEmissionOrderOfCode(p.code.cis, orderId);
        }
        this.store.saveEmissionOrder({ orderId, gtin, quantity: qty, status: 'RECEIVED', received: codes.length });
        ordered.push({ gtin, orderId, count: codes.length });
        pool = this.store.freeCodes(gtin, units.length);
      }
      units.forEach((u, i) => {
        const c = pool[i];
        if (!c) return;
        this.store.saveCode({ ...c, shipmentId, offerId: u.offerId, sku: u.sku, itemIndex: u.index });
        this.store.logEvent({ cis: c.cis, shipmentId, type: 'RESERVE', ok: true, details: { itemIndex: u.index, offerId: u.offerId } });
      });
    }
    const after = await this.shipment(shipmentId);
    const missing = after?.units.filter((u) => !u.code).length ?? 0;
    return {
      ok: missing === 0,
      message: missing === 0 ? 'Коды закреплены за футболками. Можно печатать этикетки.' : `Не хватило кодов для ${missing} футболок.`,
      ordered,
      shipment: after,
    };
  }

  /** Этикетки отправления (свои коды, закреплённые за позициями). После печати — статус PRINTED. */
  async labels(shipmentId: string, markPrinted = true): Promise<LabelItem[]> {
    const q = await this.shipment(shipmentId);
    if (!q) return [];
    const items: LabelItem[] = [];
    for (const u of q.units) {
      const c = u.code;
      if (!c || !c.emissionOrderId) continue;
      const p = parseCode(c.full);
      items.push({
        fullCode: c.full,
        gtin: c.gtin,
        serial: p.ok ? p.code.serial : '',
        offerId: u.offerId,
        size: u.catalog?.size,
        color: u.catalog?.color,
        shipmentId,
        position: u.index + 1,
        marketplace: q.marketplace,
      });
      if (markPrinted && c.status === 'ORDERED') this.store.saveCode({ ...c, status: 'PRINTED' });
    }
    if (markPrinted && items.length) this.store.logEvent({ shipmentId, type: 'PRINT_LABELS', ok: true, details: { count: items.length } });
    return items;
  }

  /** Передать все коды отправления в маркетплейс. */
  async attach(shipmentId: string) {
    const q = await this.shipment(shipmentId);
    if (!q) return { ok: false, message: `Отправление ${shipmentId} не найдено.` };
    if (!q.readyToAttach) {
      return { ok: false, message: 'Не все футболки отсканированы или у артикула нет GTIN.', shipment: q };
    }
    const marks = q.units.map((u) => ({ sku: u.sku, mark: u.code!.full }));
    const res = await this.marketplace.attachMarks(shipmentId, marks);
    this.store.logEvent({ shipmentId, type: res.dryRun ? 'ATTACH_DRY_RUN' : 'ATTACH', ok: res.ok, details: res });
    if (res.ok && !res.dryRun) {
      for (const u of q.units) this.store.saveCode({ ...u.code!, status: 'ATTACHED' });
    }
    return {
      ok: res.ok,
      dryRun: res.dryRun,
      message: res.dryRun
        ? 'Проверка пройдена. Запись в Ozon выключена (OZON_WRITE_ENABLED=false) — коды не отправлены.'
        : res.ok
          ? 'Коды переданы в Ozon и приняты.'
          : `Ozon не принял коды: ${res.errors.join('; ')}`,
      errors: res.errors,
      shipment: await this.shipment(shipmentId),
    };
  }

  lookup(offerIdOrGtin: string) {
    const byOffer = this.store.gtinFor(offerIdOrGtin);
    if (byOffer) return { offer: byOffer, sameGtinOffers: this.store.offersForGtin(byOffer.gtin) };
    return { offer: null, sameGtinOffers: this.store.offersForGtin(offerIdOrGtin.padStart(14, '0')) };
  }

  codeInfo(raw: string) {
    const parsed = parseCode(raw);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    return {
      ok: true,
      code: parsed.code,
      journal: this.store.getCode(parsed.code.cis),
      catalog: this.store.offersForGtin(parsed.code.gtin),
      history: this.store.eventsFor({ cis: parsed.code.cis }),
    };
  }
}
