import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ordersApi } from '../api/orders';
import { useAuth } from '../context/useAuth';
import type { OrderPhoto } from '../types/index';
import type { OrderMoney } from '../utils/order-money';

/**
 * Всё, от чего зависят деньги заказа. Поменялось хоть что-то — расчёт
 * спрашиваем заново: карточка обновляет заказ по-разному (и ответом
 * сервера, и повторным запросом), и на одно «заказ обновился» надежды нет.
 */
export function moneySignature(order: OrderPhoto): string {
  return JSON.stringify([
    order.updatedAt,
    order.status,
    order.totalOrder,
    order.deliveryMethod,
    order.deliveryCost,
    order.deliveryMkadKm,
    order.designDevelopmentCost,
    order.urgencyFee,
    order.discountAmount,
    order.executor?.id,
    order.items,
    order.tshirtItems,
    order.canvasItems,
    order.accruals,
  ]);
}

/** Расчёт по заказу. `null` — смотрит не владелец или заказ с площадки. */
export function useOrderMoney(order: OrderPhoto): OrderMoney | null {
  const { user } = useAuth();
  const positions =
    (order.items?.length ?? 0) +
    (order.tshirtItems?.length ?? 0) +
    (order.canvasItems?.length ?? 0);
  const enabled =
    user?.role === 'ADMIN' && !order.isMarketplacePrint && positions > 0;
  const { data } = useQuery({
    queryKey: ['order-money', order.id, moneySignature(order)],
    queryFn: () => ordersApi.money(order.id),
    enabled,
    // Пока считается новое число, старое остаётся на месте — блок не мигает.
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
  return enabled ? (data ?? null) : null;
}
