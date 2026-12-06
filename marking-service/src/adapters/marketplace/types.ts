/**
 * Разъём «маркетплейс». Ядро сервиса знает только этот интерфейс.
 * Сейчас реализация — Ozon; WB подключается отдельным адаптером без правок ядра.
 */

/** Одна единица товара в отправлении (позиция с количеством 2 = две единицы). */
export interface ShipmentUnit {
  /** Порядковый номер единицы в отправлении: 0, 1, 2… */
  index: number;
  sku: string;
  offerId: string;
  name: string;
}

export interface Shipment {
  id: string;
  marketplace: string;
  warehouseId: string;
  warehouseName?: string;
  status: string;
  shipBy?: string;
  units: ShipmentUnit[];
  /** Маркетплейс требует код ЧЗ для этих SKU (обязательно) */
  markRequiredSkus: string[];
}

export interface MarkToAttach {
  sku: string;
  /** Полный код с разделителями GS. */
  mark: string;
}

export interface AttachResult {
  ok: boolean;
  /** dry-run: запись выключена настройкой, ничего не отправили. */
  dryRun: boolean;
  status?: string;
  errors: string[];
  raw?: unknown;
}

export interface MarketplacePort {
  readonly name: string;
  /** Отправления своих складов, ожидающие сборки. */
  listPending(): Promise<Shipment[]>;
  getShipment(id: string): Promise<Shipment | null>;
  /** Проверить коды без записи (если площадка умеет). */
  validateMarks(shipmentId: string, marks: MarkToAttach[]): Promise<AttachResult>;
  /** Записать коды в отправление и дождаться результата проверки. */
  attachMarks(shipmentId: string, marks: MarkToAttach[]): Promise<AttachResult>;
}
