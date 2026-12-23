import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { ordersApi } from '../../api/orders';
import type { OrderPhoto } from '../../types/index';

const button =
  'inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-lg transition-colors';

/** Записать или поправить Telegram покупателя с площадки. */
export function ClientTelegramForm({
  orderId,
  initial = '',
  onClose,
}: {
  orderId: string;
  initial?: string;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState(initial);

  const save = useMutation({
    mutationFn: (value: string) => ordersApi.setClientTelegram(orderId, value),
    onSuccess: (updated: OrderPhoto) => {
      qc.setQueryData(['order', orderId], updated);
      qc.invalidateQueries({ queryKey: ['orders'] });
      // Кнопка «Запросить данные» у макета смотрит на этот же ник.
      qc.invalidateQueries({ queryKey: ['layout-ask', orderId] });
      onClose();
      toast.success(
        updated.clientTelegram
          ? 'Telegram клиента записан'
          : 'Telegram клиента убран',
      );
    },
    onError: (error: unknown) => {
      // Сервер объясняет, что именно не подошло («это приглашение в чат,
      // а не аккаунт»). Своего текста здесь не придумываем.
      const message =
        (error as { response?: { data?: { message?: string } } })?.response?.data
          ?.message ?? 'Не удалось записать Telegram клиента';
      toast.error(message);
    },
  });

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <input
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') save.mutate(draft);
          if (e.key === 'Escape') onClose();
        }}
        placeholder="@username или ссылка t.me/…"
        aria-label="Telegram клиента"
        className="w-56 rounded-lg border border-gray-200 px-2.5 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
      />
      <button
        type="button"
        onClick={() => save.mutate(draft)}
        disabled={save.isPending}
        className={`${button} text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 disabled:opacity-50`}
      >
        <Check size={13} aria-hidden="true" /> Записать
      </button>
      <button
        type="button"
        onClick={onClose}
        aria-label="Отменить"
        className="p-1.5 text-gray-400 hover:text-gray-600"
      >
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
}
