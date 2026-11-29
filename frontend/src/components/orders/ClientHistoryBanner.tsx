import { useQuery } from '@tanstack/react-query';
import { History, Star } from 'lucide-react';
import { api } from '../../api/client';

export interface ClientHistory {
  orders: {
    id: string;
    numberOrder: string;
    createdAt: string;
    status: string;
    sourceOrder: string;
    productCategory: string;
    totalOrder: number;
    reviewLeft: boolean;
    reviewAskedAt: string | null;
  }[];
  reviewLeftOn: string | null;
  reviewAskedOn: { numberOrder: string; at: string } | null;
}

export const clientHistoryApi = {
  get: async (orderId: string): Promise<ClientHistory> => {
    const { data } = await api.get<ClientHistory>(`/order-photo/${orderId}/client-history`);
    return data;
  },
};

function day(v: string) {
  return new Date(v).toLocaleDateString('ru-RU');
}

/**
 * «Клиент уже заказывал» — прямо в карточке заказа (29.11.2026).
 *
 * Человек узнаётся по любой примете: ник, телефон, MAX, Авито, почта.
 * Главное здесь — отзыв: если он уже оставлен или про него уже просили,
 * менеджер видит это до того, как попросит ещё раз.
 */
export function ClientHistoryBanner({ orderId }: { orderId: string }) {
  const { data } = useQuery({
    queryKey: ['client-history', orderId],
    queryFn: () => clientHistoryApi.get(orderId),
    staleTime: 60_000,
  });
  if (!data || data.orders.length === 0) return null;

  const count = data.orders.length;
  const list = data.orders.slice(0, 5).map((o) => `${o.numberOrder} (${day(o.createdAt)})`);

  return (
    <div className="rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-sm text-indigo-900">
      <div className="flex items-start gap-2">
        <History size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
        <div>
          <b>Клиент уже заказывал</b> — ещё {count} {plural(count, 'заказ', 'заказа', 'заказов')}:{' '}
          {list.join(', ')}
          {count > 5 ? ' и другие' : ''}.
        </div>
      </div>
      {(data.reviewLeftOn || data.reviewAskedOn) && (
        <div className="mt-2 flex items-start gap-2 font-medium">
          <Star size={16} className="mt-0.5 shrink-0 text-amber-500" aria-hidden="true" />
          <span>
            {data.reviewLeftOn
              ? `Отзыв уже оставлял (заказ ${data.reviewLeftOn}) — просить снова не нужно.`
              : `Про отзыв уже просили ${day(data.reviewAskedOn!.at)} (заказ ${data.reviewAskedOn!.numberOrder}) — повторно не просим.`}
          </span>
        </div>
      )}
    </div>
  );
}

function plural(n: number, one: string, few: string, many: string) {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return few;
  return many;
}
