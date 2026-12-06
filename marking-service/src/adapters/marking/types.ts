/**
 * Разъём «система маркировки» (Честный знак). Реализация — этапы 2–3.
 *
 * Что сюда войдёт (API ЦРПТ: СУЗ + True API, товарная группа lp):
 *  - orderCodes      — заказ кодов в СУЗ под GTIN (OMS ID + идентификатор соединения);
 *  - fetchCodes      — получить выпущенные коды заказа;
 *  - reportApplied   — отчёт о нанесении;
 *  - introduce       — ввод в оборот «Производство РФ» (LP_INTRODUCE_GOODS);
 *  - withdraw        — вывод из оборота «Дистанционная продажа»;
 *  - returnToTurnover — возврат в оборот после возврата покупателя;
 *  - codeInfo        — статус и владелец кода (проверка «код наш и в обороте»).
 *
 * Все документы подписываются УКЭП через SignerPort.
 */
export interface CodeInfo {
  cis: string;
  gtin: string;
  status: string;
  ownerInn?: string;
  producerInn?: string;
}

export interface MarkingSystemPort {
  readonly name: string;
  codeInfo(cisList: string[]): Promise<CodeInfo[]>;
  orderCodes?(gtin: string, quantity: number): Promise<{ orderId: string }>;
  fetchCodes?(orderId: string, gtin: string, quantity: number): Promise<string[]>;
  reportApplied?(codes: string[]): Promise<{ reportId: string }>;
  introduce?(codes: string[], params: Record<string, unknown>): Promise<{ docId: string }>;
  withdraw?(codes: string[], reason: 'DISTANCE' | string): Promise<{ docId: string }>;
  returnToTurnover?(codes: string[]): Promise<{ docId: string }>;
}
