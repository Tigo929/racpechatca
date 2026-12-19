import type { CostSettings } from './order-cogs';

/**
 * Сколько платим перевозчику. Самовывоз и отгрузки маркетплейсам сюда не
 * попадают: там доставка либо не наша, либо её нет.
 */
export function deliveryPaidFor(method: string, s: CostSettings): number {
  if (method === 'YANDEX_PVZ') return s.deliveryCostYandexPvz;
  if (method === 'OZON_PVZ') return s.deliveryCostOzonPvz;
  // Своя доставка производства холстов по Москве: платим 700, клиенту
  // называем 800 — разница остаётся у нас и должна попасть в отчёт.
  if (method === 'PRODUCTION_MSK') return s.canvasDeliveryCost;
  return 0;
}

/** Стоимость отправления Ozon: факт, иначе оценка (доставка + страховка). */
export function ozonShipmentCost(
  sh:
    | {
        actualCost: number | null;
        estimatedCost: number | null;
        estimatedInsurance: number | null;
        status?: string;
      }
    | null
    | undefined,
): number | null {
  if (!sh) return null;
  // Отменённое до сдачи отправление денег не стоило.
  if (sh.status === 'CANCELLED') return null;
  if (sh.actualCost !== null) return sh.actualCost;
  if (sh.estimatedCost === null && sh.estimatedInsurance === null) return null;
  return (sh.estimatedCost ?? 0) + (sh.estimatedInsurance ?? 0);
}
