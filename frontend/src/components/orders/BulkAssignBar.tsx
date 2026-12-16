import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { UserCheck, X } from 'lucide-react';
import { ordersApi } from '../../api/orders';
import { usersApi } from '../../api/users';
import { Modal } from '../ui/Modal';
import { displayOrderNumber } from '../../utils/order-number';
import { ordersWord } from '../../utils/bulk-ship';
import { getErrorMessage } from '../../utils/get-error-message';
import type { BulkAssignResult, OrderPhoto } from '../../types/index';

interface Props {
  selected: OrderPhoto[];
  onClear: () => void;
  /** Назначенные уходят из выбора, не прошедшие остаются. */
  onFinished: (failedIds: string[]) => void;
}

/** Полоса внизу экрана, пока выбраны фотозаказы без исполнителя. */
export function BulkAssignBar({ selected, onClear, onFinished }: Props) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [executorId, setExecutorId] = useState('');
  const [failures, setFailures] = useState<BulkAssignResult['results']>([]);

  const { data: users = [], isLoading, isError } = useQuery({
    queryKey: ['users'],
    queryFn: usersApi.getAll,
    staleTime: 60_000,
    enabled: open,
  });
  // Свободные сверху — как в карточке заказа.
  const executors = users
    .filter((u) => u.role === 'EXECUTOR' && u.isActive !== false)
    .sort((a, b) => (a.activeOrdersCount ?? 0) - (b.activeOrdersCount ?? 0));
  const chosen = executors.find((u) => u.id === executorId);

  const assign = useMutation({
    mutationFn: () => ordersApi.bulkAssign(selected.map((o) => o.id), executorId),
    onSuccess: (res) => {
      setOpen(false);
      setExecutorId('');
      for (const key of ['orders', 'order', 'executor-workload', 'users']) {
        void qc.invalidateQueries({ queryKey: [key] });
      }
      if (res.assigned > 0) {
        toast.success(`${chosen?.username ?? 'Исполнитель'}: назначено ${ordersWord(res.assigned)}`);
      }
      const failed = res.results.filter((r) => !r.ok);
      setFailures(failed);
      onFinished(failed.map((r) => r.id));
    },
    onError: (e: unknown) => toast.error(getErrorMessage(e, 'Не удалось назначить — попробуйте ещё раз')),
  });

  return (
    <>
      {selected.length > 0 && (
        <div
          role="region"
          aria-label="Действия с выбранными заказами"
          className="sticky bottom-3 z-20 mx-auto flex max-w-xl items-center gap-2 rounded-2xl bg-gray-900 px-4 py-2.5 text-white shadow-xl"
        >
          <span className="flex-1 text-sm font-medium tabular-nums">
            Выбрано: {ordersWord(selected.length)}
          </span>
          <button
            type="button"
            onClick={onClear}
            className="inline-flex min-h-[40px] items-center gap-1 rounded-lg px-3 text-sm text-gray-300 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
          >
            <X size={14} aria-hidden="true" /> Снять
          </button>
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-indigo-500 px-3.5 text-sm font-semibold text-white hover:bg-indigo-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300"
          >
            <UserCheck size={14} aria-hidden="true" /> Назначить исполнителя
          </button>
        </div>
      )}

      <Modal
        open={open}
        onClose={() => !assign.isPending && setOpen(false)}
        title={`Кому назначить ${ordersWord(selected.length)}?`}
      >
        <div className="space-y-4">
          <ul className="flex flex-wrap gap-1.5">
            {selected.map((o) => (
              <li
                key={o.id}
                className="rounded-md bg-indigo-50 px-2 py-0.5 font-mono text-xs font-semibold text-indigo-700 tabular-nums"
              >
                {displayOrderNumber(o)}
              </li>
            ))}
          </ul>
          {isLoading && <p className="text-sm text-gray-500">Загружаем исполнителей…</p>}
          {isError && <p className="text-sm text-red-600">Список исполнителей не загрузился — закройте окно и откройте снова.</p>}
          {!isLoading && !isError && executors.length === 0 && (
            <p className="text-sm text-gray-500">Активных исполнителей нет.</p>
          )}
          <div role="radiogroup" aria-label="Исполнитель" className="space-y-1.5">
            {executors.map((u) => (
              <label
                key={u.id}
                className={`flex min-h-[44px] cursor-pointer items-center gap-3 rounded-lg border px-3 text-sm ${
                  executorId === u.id ? 'border-indigo-500 bg-indigo-50' : 'border-gray-200 hover:bg-gray-50'
                }`}
              >
                <input
                  type="radio"
                  name="bulk-executor"
                  className="h-4 w-4 accent-indigo-600"
                  checked={executorId === u.id}
                  onChange={() => setExecutorId(u.id)}
                />
                <span className="flex-1 font-medium text-gray-900">{u.username}</span>
                <span className="text-xs text-gray-500">
                  {(u.activeOrdersCount ?? 0) === 0 ? 'свободен' : `${u.activeOrdersCount} в работе`}
                  {u.rateBasisPoints === null && ' · ставка не назначена'}
                </span>
              </label>
            ))}
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setOpen(false)}
              disabled={assign.isPending}
              className="min-h-[44px] rounded-lg px-4 text-sm font-medium text-gray-600 hover:bg-gray-100 disabled:opacity-50"
            >
              Отмена
            </button>
            <button
              type="button"
              onClick={() => assign.mutate()}
              disabled={!chosen || assign.isPending}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-indigo-600 px-4 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              <UserCheck size={14} aria-hidden="true" />
              {assign.isPending ? 'Назначаем…' : 'Назначить'}
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        open={failures.length > 0}
        onClose={() => setFailures([])}
        title={`Не назначены: ${ordersWord(failures.length)}`}
      >
        <ul className="space-y-2">
          {failures.map((f) => (
            <li key={f.id} className="rounded-lg border border-red-100 bg-red-50 px-3 py-2 text-sm">
              <span className="font-mono font-semibold text-red-800">{f.numberOrder ?? 'Заказ'}</span>
              <span className="text-red-700"> — {f.error}</span>
            </li>
          ))}
        </ul>
        <div className="mt-3 flex justify-end">
          <button
            type="button"
            onClick={() => setFailures([])}
            className="min-h-[44px] rounded-lg bg-gray-900 px-4 text-sm font-semibold text-white hover:bg-gray-800"
          >
            Понятно
          </button>
        </div>
      </Modal>
    </>
  );
}
