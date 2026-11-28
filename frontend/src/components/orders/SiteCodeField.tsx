import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { ordersApi } from '../../api/orders';
import type { OrderPhoto } from '../../types/index';

/**
 * «Код с сайта» в карточке заказа.
 *
 * Клиент, нажавший на сайте «Написать», присылает в первом сообщении
 * код («Код: K7M2H»). Менеджер вставляет его сюда — можно вставить и всё
 * сообщение целиком, — и заказ получает метки рекламы того визита.
 * Без этого заказы из переписки рекламе не засчитываются.
 */
export function SiteCodeField({ order }: { order: OrderPhoto }) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState('');
  const attributed = !!(order.yclid?.trim() || order.utmSource?.trim());

  const save = useMutation({
    mutationFn: (value: string) => ordersApi.linkSiteCode(order.id, value),
    onSuccess: (updated: OrderPhoto) => {
      qc.setQueryData(['order', order.id], updated);
      qc.invalidateQueries({ queryKey: ['orders'] });
      setDraft('');
      toast.success(
        updated.yclid || updated.utmSource
          ? 'Код привязан: заказ засчитан рекламе'
          : 'Код привязан: клиент пришёл не с рекламы',
      );
    },
    onError: (error: unknown) => {
      const message =
        (error as { response?: { data?: { message?: string } } })?.response
          ?.data?.message ?? 'Не удалось привязать код';
      toast.error(message);
    },
  });

  if (attributed) {
    return (
      <div className="text-sm text-gray-600">
        <span className="text-gray-500">Реклама: </span>
        {order.yclid ? 'клик Директа' : `метка ${order.utmSource}`}
      </div>
    );
  }

  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (draft.trim()) save.mutate(draft);
      }}
    >
      <label htmlFor={`site-code-${order.id}`} className="text-sm text-gray-500">
        Код с сайта
      </label>
      <input
        id={`site-code-${order.id}`}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder="K7M2H или сообщение клиента"
        className="w-56 rounded-lg border border-gray-200 px-2.5 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
      />
      <button
        type="submit"
        disabled={!draft.trim() || save.isPending}
        className="rounded-lg bg-gray-900 px-3 py-1.5 text-sm text-white disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
      >
        Привязать
      </button>
    </form>
  );
}
