/**
 * Сценарии сервиса — то, что делает человек на станции упаковки и агент через MCP.
 *
 *  queue()    — очередь: отправления своих складов, по каждой единице — какой
 *               GTIN нужен и привязан ли уже код;
 *  scan()     — проверить отсканированный код для позиции и привязать его;
 *  attach()   — когда все единицы отправления отсканированы — передать коды
 *               в маркетплейс (или показать, что ушло бы, если запись выключена);
 *  unbind()   — отвязать код от позиции (ошиблись, переклеили).
 */
import type { MarketplacePort, Shipment } from '../adapters/marketplace/types.js';
import type { Store, CodeRecord, CatalogEntry } from '../core/store.js';
import { verifyScan, type VerifyResult } from '../core/verify.js';
import { parseCode } from '../core/datamatrix.js';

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
    const scanned = units.every((u) => u.code && ['SCANNED', 'INTRODUCED', 'ATTACHED'].includes(u.code.status));
    return {
      id: s.id,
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
    const result = verifyScan({
      raw,
      shipmentId,
      itemIndex,
      offerId: unit.offerId,
      expected: this.store.gtinFor(unit.offerId),
      known,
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
    const prev = this.store.codesForShipment(shipmentId).find((c) => c.itemIndex === itemIndex);
    if (prev && prev.cis !== result.code.cis) {
      this.store.releaseCode(prev.cis);
      this.store.logEvent({ cis: prev.cis, shipmentId, type: 'UNBIND', ok: true, details: { reason: 'replaced' } });
    }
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

  unbind(shipmentId: string, itemIndex: number): boolean {
    const c = this.store.codesForShipment(shipmentId).find((x) => x.itemIndex === itemIndex);
    if (!c || c.status === 'ATTACHED' || c.status === 'SHIPPED') return false;
    this.store.releaseCode(c.cis);
    this.store.logEvent({ cis: c.cis, shipmentId, type: 'UNBIND', ok: true, details: { itemIndex } });
    return true;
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
