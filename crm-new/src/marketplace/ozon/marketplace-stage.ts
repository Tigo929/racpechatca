import type { OzonOrderGroup } from './ozon-order-status';

/**
 * Где сейчас посылка с площадки — глазами покупателя.
 *
 * Группы ozon-order-status отвечают на вопрос «что делать нам» и кончаются
 * на «везут». Покупателю важно другое: посылка ещё едет или уже лежит в
 * пункте. Ozon различает это только подстатусом: статус у обеих
 * `delivering`, а подстатус у той, что ждёт в пункте, —
 * `posting_in_pickup_point` (сверено с живым кабинетом 23.12.2026).
 */
export type MarketplaceStage =
  | 'TO_SHIP'
  | 'IN_TRANSIT'
  | 'AT_PICKUP_POINT'
  | 'DELIVERED'
  | 'CANCELLED'
  | 'PROBLEM';

const STAGE_BY_GROUP: Record<OzonOrderGroup, MarketplaceStage> = {
  to_ship: 'TO_SHIP',
  in_transit: 'IN_TRANSIT',
  delivered: 'DELIVERED',
  problem: 'PROBLEM',
  cancelled: 'CANCELLED',
};

export const PICKUP_POINT_SUBSTATUS = 'posting_in_pickup_point';

export function marketplaceStage(posting: {
  group: OzonOrderGroup;
  substatus?: string | null;
}): MarketplaceStage {
  if (
    posting.group === 'in_transit' &&
    posting.substatus === PICKUP_POINT_SUBSTATUS
  ) {
    return 'AT_PICKUP_POINT';
  }
  return STAGE_BY_GROUP[posting.group];
}
