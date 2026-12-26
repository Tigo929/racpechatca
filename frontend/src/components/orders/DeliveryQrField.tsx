import { useMutation, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { FileText, QrCode } from 'lucide-react';
import { deliveryQrApi } from '../../api/deliveryQr';
import { useBlobUrl } from '../../hooks/useBlobUrl';
import type { OrderPhoto } from '../../types/index';
import { getErrorMessage } from '../../utils/get-error-message';
import { useDropGuard, useFileDrop } from '../print-editor/useFileDrop';

/**
 * «QR доставки Ozon» в заявке исполнителю.
 *
 * Исполнитель видит файл в своём портале, поэтому поле живёт отдельно от
 * ТЗ-файлов: те уходят в Telegram, и замена одних не должна стирать другие.
 */
export function DeliveryQrField({
  orderId,
  file,
}: {
  orderId: string;
  /** Имя файла на сервере; у нового QR оно новое. */
  file: string | null;
}) {
  const qc = useQueryClient();
  const preview = useBlobUrl(file, () => deliveryQrApi.file(orderId));

  const save = useMutation({
    mutationFn: (next: File | null): Promise<{ deliveryQrFile: string | null }> =>
      next ? deliveryQrApi.upload(orderId, next) : deliveryQrApi.remove(orderId),
    onSuccess: ({ deliveryQrFile }) => {
      qc.setQueryData<OrderPhoto>(
        ['order', orderId],
        (order) => order && { ...order, deliveryQrFile },
      );
      toast.success(
        deliveryQrFile ? 'QR доставки приложен' : 'QR доставки убран',
      );
    },
    onError: (error) =>
      toast.error(getErrorMessage(error, 'Не удалось сохранить QR')),
  });

  const drop = useFileDrop(([dropped]) => {
    if (!save.isPending) save.mutate(dropped);
  });
  useDropGuard();

  return (
    <div
      {...drop.handlers}
      data-testid="delivery-qr"
      className={`flex items-center gap-3 flex-wrap rounded-lg border border-dashed p-2 text-xs transition-colors ${
        drop.over
          ? 'border-indigo-500 bg-indigo-50'
          : 'border-gray-200 bg-gray-50/40'
      }`}
    >
      {file && (
        <a
          href={preview ?? undefined}
          target="_blank"
          rel="noreferrer"
          title="Открыть QR доставки"
          className="flex h-14 w-14 shrink-0 items-center justify-center rounded border border-gray-200 bg-white"
        >
          {preview && !file.endsWith('.pdf') ? (
            <img
              src={preview}
              alt="QR доставки Ozon"
              className="h-full w-full object-contain"
            />
          ) : (
            <span className="flex flex-col items-center text-gray-500">
              <FileText size={18} aria-hidden="true" />
              {preview ? 'PDF' : '…'}
            </span>
          )}
        </a>
      )}
      <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-sm font-medium text-indigo-700 transition-colors hover:bg-indigo-100">
        <QrCode size={13} aria-hidden="true" />
        {file ? 'Заменить QR доставки Ozon' : 'QR доставки Ozon'}
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp,application/pdf"
          className="hidden"
          disabled={save.isPending}
          onChange={(e) => {
            const picked = e.target.files?.[0];
            e.target.value = '';
            if (picked) save.mutate(picked);
          }}
        />
      </label>
      {file && (
        <button
          type="button"
          disabled={save.isPending}
          onClick={() => {
            if (window.confirm('Убрать QR доставки? Исполнитель его больше не увидит.'))
              save.mutate(null);
          }}
          className="text-gray-500 underline hover:text-red-700"
        >
          Убрать
        </button>
      )}
      <span className="text-gray-500">
        {save.isPending
          ? 'Сохраняем…'
          : drop.over
            ? 'Отпустите — QR приложится'
            : file
              ? 'Исполнитель видит его в своём портале'
              : 'Картинка или PDF, можно перетащить'}
      </span>
    </div>
  );
}
