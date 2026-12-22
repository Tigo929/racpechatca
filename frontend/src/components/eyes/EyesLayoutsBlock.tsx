import { lazy, Suspense, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Eye, Pencil, Plus, Trash2 } from 'lucide-react';
import { approvalsApi } from '../../api/approvals';
import { eyesLayoutsApi } from '../../api/eyesLayouts';
import type { ItemTshirt } from '../../types/index';
import { positionLabel } from '../../utils/approval-coverage';
import { getErrorMessage } from '../../utils/get-error-message';
import { ApprovalEditor } from '../approval/ApprovalEditor';
import { SHEET_MM, inkForShirt, parseEyesState } from './eyes-state';

// Редактор тянет за собой разбор шрифтов и сборку PDF — грузим по нажатию.
const EyesEditor = lazy(() =>
  import('./EyesEditor').then((m) => ({ default: m.EyesEditor })),
);

interface Props {
  orderId: string;
  orderNumber: string;
  /** Номер для покупателя: у заказа с площадки он другой. */
  displayNumber: string;
  tshirtItems: ItemTshirt[];
}

/** «Глаза» с маркетплейса узнаём по артикулу: eyes-black-M. */
const isEyes = (item: ItemTshirt) =>
  /^eyes-/i.test(item.marketplaceArticle?.trim() ?? '');

const link =
  'inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-50 disabled:opacity-50';

/**
 * Макет «Глаза» в карточке заказа.
 *
 * У заказов с артикулом eyes-… блок стоит крупно с готовой кнопкой. Такие
 * же футболки заказывают и напрямую, без артикула, поэтому у остальных
 * заказов остаётся одна неброская кнопка.
 */
export function EyesLayoutsBlock({
  orderId,
  orderNumber,
  displayNumber,
  tshirtItems,
}: Props) {
  const qc = useQueryClient();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [approvalId, setApprovalId] = useState<string | null>(null);
  const queryKey = ['eyes-layouts', orderId];

  const { data: layouts = [], isLoading } = useQuery({
    queryKey,
    queryFn: () => eyesLayoutsApi.list(orderId),
  });

  const createMutation = useMutation({
    mutationFn: (itemId?: string) => eyesLayoutsApi.create(orderId, itemId),
    onSuccess: (created) => {
      qc.setQueryData(queryKey, [...layouts, created]);
      setEditingId(created.id);
    },
    onError: (error) =>
      toast.error(getErrorMessage(error, 'Не удалось создать макет')),
  });

  const removeMutation = useMutation({
    mutationFn: (id: string) => eyesLayoutsApi.remove(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey });
      toast.success('Макет удалён');
    },
    onError: (error) =>
      toast.error(getErrorMessage(error, 'Не удалось удалить макет')),
  });

  const itemOf = (itemId: string | null) =>
    tshirtItems.find((item) => item.id === itemId) ??
    (tshirtItems.length === 1 ? tshirtItems[0] : undefined);
  const covered = new Set(layouts.map((row) => itemOf(row.itemId)?.id));
  const eyesItems = tshirtItems.filter(isEyes);
  const waiting = eyesItems.filter((item) => !covered.has(item.id));
  const editing = layouts.find((row) => row.id === editingId);
  const editingItem = editing ? itemOf(editing.itemId) : undefined;

  /**
   * Ставит макет на лист согласования.
   *
   * Лист, который клиент ещё не видел, обновляем на месте. Отправленный не
   * трогаем: по нему видно, что клиент подтвердил, — делаем новую версию.
   */
  const toApproval = async (png: Blob) => {
    const list = await approvalsApi.list(orderId);
    const open = list.find(
      (row) =>
        (editingItem ? row.itemId === editingItem.id : true) &&
        ['DRAFT', 'READY'].includes(row.status) &&
        !row.telegramDelivery,
    );
    const target =
      open ??
      (await approvalsApi.create({
        orderId,
        ...(editingItem
          ? { itemId: editingItem.id }
          : { shirtColor: 'Чёрный', shirtSize: 'M' as const }),
      }));
    const sides = target.requiredSides ?? [];
    const side =
      sides.includes('FRONT') && !sides.includes('BACK') ? 'FRONT' : 'BACK';
    await approvalsApi.uploadPrint(
      target.id,
      side,
      new File([png], `${orderNumber} глаза.png`, { type: 'image/png' }),
      SHEET_MM,
    );
    void qc.invalidateQueries({ queryKey: ['approvals', orderId] });
    void qc.invalidateQueries({ queryKey: ['approval', target.id] });
    setEditingId(null);
    setApprovalId(target.id);
  };

  const editors = (
    <>
      {editing && (
        <Suspense
          fallback={
            <div
              role="status"
              className="fixed inset-0 z-[60] flex items-center justify-center bg-white text-sm text-gray-500"
            >
              Открываем редактор…
            </div>
          }
        >
          <EyesEditor
            key={editing.id}
            layout={editing}
            orderNumber={orderNumber}
            itemLabel={editingItem ? positionLabel(editingItem) : null}
            defaultInk={inkForShirt(editingItem?.color)}
            onClose={() => setEditingId(null)}
            onToApproval={toApproval}
          />
        </Suspense>
      )}
      {approvalId && (
        <ApprovalEditor
          approvalId={approvalId}
          orderNumber={displayNumber}
          onClose={() => setApprovalId(null)}
        />
      )}
    </>
  );

  if (isLoading) return null;

  if (eyesItems.length === 0 && layouts.length === 0) {
    return (
      <div>
        <button
          onClick={() => createMutation.mutate(tshirtItems[0]?.id)}
          disabled={createMutation.isPending}
          className={link}
        >
          <Eye size={13} aria-hidden="true" />
          Собрать макет «Глаза»
        </button>
        {editors}
      </div>
    );
  }

  return (
    <div className="space-y-2 rounded-xl border-2 border-amber-300 bg-amber-50 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="inline-flex items-center gap-2 text-sm font-semibold text-amber-900">
          <Eye size={16} aria-hidden="true" />
          Макет «Глаза»
        </p>
        {waiting.length === 0 && (
          <button
            onClick={() => createMutation.mutate(eyesItems[0]?.id ?? tshirtItems[0]?.id)}
            disabled={createMutation.isPending}
            className={link}
          >
            <Plus size={13} aria-hidden="true" />
            Ещё один макет
          </button>
        )}
      </div>

      {waiting.map((item) => (
        <div
          key={item.id}
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white px-3 py-2"
        >
          <span className="text-sm text-gray-700">
            {positionLabel(item)}
            {item.quantity > 1 && ` × ${item.quantity}`}
          </span>
          <button
            onClick={() => createMutation.mutate(item.id)}
            disabled={createMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-amber-600 disabled:opacity-60"
          >
            <Eye size={14} aria-hidden="true" />
            Создать макет
          </button>
        </div>
      ))}

      {layouts.map((row) => {
        const item = itemOf(row.itemId);
        const state = parseEyesState(row.state, 'white');
        const title = [state.name.text, state.date.text]
          .map((text) => text.trim())
          .filter(Boolean)
          .join(' · ');
        return (
          <div
            key={row.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white px-3 py-2"
          >
            <span className="min-w-0 text-sm text-gray-700">
              <span className="font-semibold text-gray-900">
                {title || 'Без имени и даты'}
              </span>
              {item && ` · ${positionLabel(item)}`}
              {!row.photoFile && (
                <span className="text-red-700"> · нет фото</span>
              )}
            </span>
            <span className="flex gap-1.5">
              <button onClick={() => setEditingId(row.id)} className={link}>
                <Pencil size={13} aria-hidden="true" />
                Открыть
              </button>
              <button
                onClick={() => {
                  if (window.confirm('Удалить этот макет вместе с фото?'))
                    removeMutation.mutate(row.id);
                }}
                aria-label={`Удалить макет ${title}`}
                className={`${link} text-red-600 hover:bg-red-50`}
              >
                <Trash2 size={13} aria-hidden="true" />
              </button>
            </span>
          </div>
        );
      })}
      {editors}
    </div>
  );
}
