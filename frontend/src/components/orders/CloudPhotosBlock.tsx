import { useMutation, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { ordersApi } from '../../api/orders';
import { cloudPhotos } from '../../utils/cloud-photos';
import { getErrorMessage } from '../../utils/get-error-message';
import type { OrderPhoto } from '../../types/index';

/** Напечатано и дальше: пересчитывать папку уже незачем. */
const FINISHED = [
  'PRINTED',
  'READY',
  'SHIPMENT_CREATED',
  'DONE',
  'SENT',
  'PAID',
  'COMPLETED',
  'CANCELLED',
];

const buttonCls =
  'inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50 active:bg-gray-100 disabled:opacity-60';

/**
 * Фотографии клиента по ссылке: сколько их в папке и сколько в заказе.
 *
 * Папку CRM считает сама, когда приходит заявка. Кнопки нужны для
 * остального: клиент открыл доступ позже, добавил снимков, или ссылку
 * вписали в примечание руками.
 */
export function CloudPhotosBlock({ order }: { order: OrderPhoto }) {
  const qc = useQueryClient();
  const cloud = cloudPhotos(order);

  const count = useMutation({
    mutationFn: (replace: boolean) =>
      ordersApi.countCloudPhotos(order.id, replace),
    onSuccess: (result) => {
      void qc.invalidateQueries({ queryKey: ['order', order.id] });
      void qc.invalidateQueries({ queryKey: ['orders'] });
      if (result.photos === null) {
        toast.error('Посчитать не вышло — причина в карточке');
      } else if (result.applied) {
        toast.success(`Вписали в заказ: ${result.photos} шт`);
      } else {
        toast.success(`В папке ${result.photos} шт`);
      }
    },
    onError: (error) =>
      toast.error(getErrorMessage(error, 'Не удалось посчитать фотографии')),
  });

  if (!cloud) return null;

  const items = order.items ?? [];
  const inOrder = items.reduce((sum, item) => sum + item.quantity, 0);
  const differs = cloud.photos !== null && cloud.photos !== inOrder;
  const editable = !FINISHED.includes(order.status);
  const ok = cloud.photos !== null && !differs;

  return (
    <div
      className={`sm:col-span-2 lg:col-span-3 rounded-xl border p-3 ${
        ok
          ? 'border-emerald-200 bg-emerald-50/60'
          : 'border-amber-200 bg-amber-50/70'
      }`}
    >
      <p className="text-xs text-gray-500">Фото по ссылке клиента</p>
      <p className="mt-0.5 break-words text-sm font-medium text-gray-900">
        {cloud.text || 'ещё не считали'}
        {differs && (
          <span className="text-amber-800"> · в заказе {inOrder} шт</span>
        )}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <a
          href={cloud.url}
          target="_blank"
          rel="noopener noreferrer"
          className={buttonCls}
        >
          <ExternalLink size={14} aria-hidden="true" /> Открыть папку
        </a>
        {editable && (
          <button
            type="button"
            className={buttonCls}
            disabled={count.isPending}
            onClick={() => count.mutate(false)}
          >
            <RefreshCw
              size={14}
              aria-hidden="true"
              className={count.isPending ? 'animate-spin' : ''}
            />
            {count.isPending
              ? 'Считаем…'
              : cloud.photos === null
                ? 'Посчитать'
                : 'Пересчитать'}
          </button>
        )}
        {editable && differs && items.length === 1 && (
          <button
            type="button"
            className="inline-flex min-h-9 items-center rounded-lg bg-amber-600 px-3 text-sm font-semibold text-white transition-colors hover:bg-amber-700 active:bg-amber-800 disabled:opacity-60"
            disabled={count.isPending}
            onClick={() => count.mutate(true)}
          >
            Вписать {cloud.photos} шт
          </button>
        )}
      </div>
    </div>
  );
}
