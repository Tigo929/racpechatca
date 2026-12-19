import { useQuery } from '@tanstack/react-query';
import { canvasProductionApi } from '../api/canvasProduction';
import { partnerSettingsApi } from '../api/partnerSettings';
import { useAuth } from '../context/useAuth';
import type { OrderPhoto } from '../types/index';
import { orderCanvasMoney, type CanvasMoney } from '../utils/canvas-money';

/**
 * Расчёт по заказу холста для карточки. `null` — показывать нечего: нет
 * холстов, смотрит не владелец или цены ещё не загрузились. Прибыль с
 * недостающей ценой доставки хуже, чем её отсутствие на секунду.
 */
export function useCanvasMoney(order: OrderPhoto): CanvasMoney | null {
  const { user } = useAuth();
  const enabled =
    user?.role === 'ADMIN' && (order.canvasItems?.length ?? 0) > 0;
  const byCarrier =
    order.deliveryMethod === 'YANDEX_PVZ' || order.deliveryMethod === 'OZON_PVZ';

  const { data: pricing } = useQuery({
    queryKey: ['canvas-production-pricing'],
    queryFn: canvasProductionApi.pricing,
    enabled,
    staleTime: 600_000,
  });
  const { data: settings } = useQuery({
    queryKey: ['partner-settings'],
    queryFn: partnerSettingsApi.get,
    enabled: enabled && byCarrier,
    staleTime: 60_000,
  });

  if (!enabled || !pricing || (byCarrier && !settings)) return null;
  return orderCanvasMoney(order, {
    production: pricing.delivery.cost,
    yandexPvz: settings?.deliveryCostYandexPvz ?? 0,
    ozonPvz: settings?.deliveryCostOzonPvz ?? 0,
  });
}
