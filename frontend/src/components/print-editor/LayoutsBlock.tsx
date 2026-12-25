import { Suspense, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Check, Pencil, Plus, Trash2 } from 'lucide-react';
import { approvalsApi } from '../../api/approvals';
import { eyesLayoutsApi, type EyesLayout } from '../../api/eyesLayouts';
import { ordersApi } from '../../api/orders';
import type { EnumApprovalSide, ItemTshirt } from '../../types/index';
import { PRINT_LOCATION_LABELS } from '../../constants';
import { positionLabel } from '../../utils/approval-coverage';
import { getErrorMessage } from '../../utils/get-error-message';
import { templateOf } from '../../utils/tshirt-template';
import { ApprovalEditor } from '../approval/ApprovalEditor';
import { CustomPrints } from '../custom-print/CustomPrints';
import { EYES_DESIGN } from '../eyes/design';
import { TemplateSelect, type TemplateChoice } from '../orders/TemplateSelect';
import { PAPA_DESIGN } from '../papa/design';
import { AskClientButton } from './AskClientButton';
import type { LayoutDesign } from './layout-design';
import { layoutsKey } from './useLayoutEditor';

const DESIGNS: LayoutDesign[] = [EYES_DESIGN, PAPA_DESIGN];

/** Что нужно от клиента: внесённое — с галочкой, остальное ждём. */
function Needs({ design, layout }: { design: LayoutDesign; layout?: EyesLayout }) {
  return (
    <ul aria-label="Нужно для макета" className="flex flex-wrap gap-1.5">
      {design.needs(layout).map(({ label, done }) => (
        <li
          key={label}
          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs ${
            done
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-gray-300 bg-white text-gray-600'
          }`}
        >
          {done && <Check size={11} aria-hidden="true" />}
          {label}
          <span className="sr-only">{done ? ' есть' : ' нужно'}</span>
        </li>
      ))}
    </ul>
  );
}

/** Готовый принт — всё, что нужно листу согласования. */
interface Print {
  item: ItemTshirt | undefined;
  /** Обычная сторона. Другую берём, только если в заказе её нет. */
  side: EnumApprovalSide;
  sheet: { widthMm: number; heightMm: number };
  image: Blob;
  name: string;
}

interface Props {
  orderId: string;
  orderNumber: string;
  /** Номер для покупателя: у заказа с площадки он другой. */
  displayNumber: string;
  tshirtItems: ItemTshirt[];
}

const link =
  'inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-50 disabled:opacity-50';

/**
 * Макеты, которые собирает редактор, — в карточке заказа.
 *
 * Дизайн решает поле «Шаблон»: у заказа с площадки оно заполнено по
 * артикулу, но его можно сменить, если покупатель взял карточку подешевле,
 * а принт просит другой. Блок дизайна стоит крупно, с готовой кнопкой на
 * каждую футболку. Макет прежнего шаблона не показываем, но и не удаляем:
 * вернут шаблон — вернётся и он.
 */
export function LayoutsBlock({
  orderId,
  orderNumber,
  displayNumber,
  tshirtItems,
}: Props) {
  const qc = useQueryClient();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [approvalId, setApprovalId] = useState<string | null>(null);
  const queryKey = layoutsKey(orderId);

  const { data: saved = [], isLoading } = useQuery({
    queryKey,
    queryFn: () => eyesLayoutsApi.list(orderId),
  });

  const createMutation = useMutation({
    mutationFn: ({
      design,
      itemId,
    }: {
      design: LayoutDesign;
      itemId?: string;
    }) => eyesLayoutsApi.create(orderId, design.kind, itemId),
    onSuccess: (created) => {
      qc.setQueryData<EyesLayout[]>(queryKey, (rows = []) => [
        ...rows,
        created,
      ]);
      setEditingId(created.id);
    },
    onError: (error) =>
      toast.error(getErrorMessage(error, 'Не удалось создать макет')),
  });

  const templateMutation = useMutation({
    mutationFn: ({ id, choice }: { id: string; choice: TemplateChoice }) =>
      ordersApi.updateTshirtItem(id, choice),
    onSuccess: (updated, { choice }) => {
      qc.setQueryData(['order', orderId], updated);
      void qc.invalidateQueries({ queryKey: ['orders'] });
      // Текст просьбы клиенту и стороны листа зависят от шаблона.
      void qc.invalidateQueries({ queryKey: ['layout-ask', orderId] });
      void qc.invalidateQueries({ queryKey: ['approvals', orderId] });
      toast.success(
        choice.printLocation
          ? `Шаблон выбран, место печати: ${PRINT_LOCATION_LABELS[choice.printLocation].toLowerCase()}`
          : 'Шаблон снят',
      );
    },
    onError: (error) =>
      toast.error(getErrorMessage(error, 'Не удалось выбрать шаблон')),
  });

  const removeMutation = useMutation({
    mutationFn: (id: string) => eyesLayoutsApi.remove(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey });
      toast.success('Удалено');
    },
    onError: (error) =>
      toast.error(getErrorMessage(error, 'Не удалось удалить')),
  });

  const itemOf = (itemId: string | null) =>
    tshirtItems.find((item) => item.id === itemId) ??
    (tshirtItems.length === 1 ? tshirtItems[0] : undefined);
  const layouts = saved.filter((row) => {
    const item = itemOf(row.itemId);
    if (!item?.template) return true;
    return row.kind === 'custom'
      ? item.template === 'custom'
      : DESIGNS.some((d) => d.kind === row.kind && d.isOrdered(item));
  });
  const editing = layouts.find((row) => row.id === editingId);
  const editingItem = editing ? itemOf(editing.itemId) : undefined;
  /*
   * Файл зовётся номером заказа: по нему его ищут на диске и у исполнителя.
   * Второй макет того же заказа получает «(2)», иначе он затёр бы первый.
   */
  const nameOf = (row: EyesLayout) => {
    const place = layouts.indexOf(row);
    return place > 0 ? `${displayNumber} (${place + 1})` : displayNumber;
  };
  const editingDesign = DESIGNS.find((d) => d.kind === editing?.kind);

  /**
   * Ставит макет на лист согласования.
   *
   * Лист, который клиент ещё не видел, обновляем на месте. Отправленный не
   * трогаем: по нему видно, что клиент подтвердил, — делаем новую версию.
   */
  const toApproval = async ({ item, side: usual, sheet, image, name }: Print) => {
    const list = await approvalsApi.list(orderId);
    const open = list.find(
      (row) =>
        (item ? row.itemId === item.id : true) &&
        ['DRAFT', 'READY'].includes(row.status) &&
        !row.telegramDelivery,
    );
    const target =
      open ??
      (await approvalsApi.create({
        orderId,
        ...(item
          ? { itemId: item.id }
          : { shirtColor: 'Чёрный', shirtSize: 'M' as const }),
      }));
    const sides = target.requiredSides ?? [];
    const side =
      sides.length === 0 || sides.includes(usual) ? usual : sides[0];
    await approvalsApi.uploadPrint(
      target.id,
      side,
      new File([image], `${name}.png`, { type: image.type }),
      sheet,
    );
    void qc.invalidateQueries({ queryKey: ['approvals', orderId] });
    void qc.invalidateQueries({ queryKey: ['approval', target.id] });
    setEditingId(null);
    setApprovalId(target.id);
  };

  if (isLoading) return null;

  const sections = DESIGNS.map((design) => ({
    design,
    items: tshirtItems.filter(design.isOrdered),
    rows: layouts.filter((row) => row.kind === design.kind),
  }));
  const large = sections.filter((s) => s.items.length > 0 || s.rows.length > 0);
  // Кастом: клиент присылает свою картинку, собирать в редакторе нечего.
  const custom = tshirtItems.filter((item) => templateOf(item) === 'custom');
  // Обычная футболка без шаблона: собрать можно любой макет. В заказе с
  // площадки лишних кнопок нет — там дизайн меняют полем «Шаблон».
  const free = tshirtItems.find(
    (item) => !item.marketplaceArticle && !templateOf(item),
  );
  // «Глаза» выбирают шаблоном, кнопка нужна только заказу без футболок.
  const small =
    free || tshirtItems.length === 0
      ? sections.filter(
          (s) =>
            !large.some((l) => l.design === s.design) &&
            !(free && s.design.kind === EYES_DESIGN.kind),
        )
      : [];

  return (
    <>
      {tshirtItems.length > 0 && (
        <div className="space-y-2 rounded-xl border border-gray-200 bg-white p-4">
          {tshirtItems.map((item) => (
            <div
              key={item.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1"
            >
              <span className="text-sm font-semibold text-gray-900">
                Шаблон
              </span>
              <TemplateSelect
                value={item.template}
                article={item.marketplaceArticle}
                label={`Шаблон: ${positionLabel(item)}`}
                disabled={templateMutation.isPending}
                onChange={(choice) =>
                  templateMutation.mutate({ id: item.id, choice })
                }
                className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 disabled:opacity-60"
              />
              <span className="text-xs text-gray-500">
                {positionLabel(item)}
                {item.quantity > 1 && ` × ${item.quantity}`}
              </span>
            </div>
          ))}
        </div>
      )}

      {large.map(({ design, items, rows }) => {
        const covered = new Set(rows.map((row) => itemOf(row.itemId)?.id));
        const waiting = items.filter((item) => !covered.has(item.id));
        return (
          <div
            key={design.kind}
            className="space-y-2 rounded-xl border-2 border-amber-300 bg-amber-50 p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="inline-flex items-center gap-2 text-sm font-semibold text-amber-900">
                <design.Icon size={16} aria-hidden="true" />
                Макет «{design.name}»
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <AskClientButton orderId={orderId} kind={design.kind} />
                {waiting.length === 0 && (
                  <button
                    onClick={() =>
                      createMutation.mutate({
                        design,
                        itemId: (items[0] ?? free ?? tshirtItems[0])?.id,
                      })
                    }
                    disabled={createMutation.isPending}
                    className={link}
                  >
                    <Plus size={13} aria-hidden="true" />
                    Ещё один макет
                  </button>
                )}
              </div>
            </div>

            {waiting.length > 0 && <Needs design={design} />}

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
                  onClick={() =>
                    createMutation.mutate({ design, itemId: item.id })
                  }
                  disabled={createMutation.isPending}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-amber-600 disabled:opacity-60"
                >
                  <design.Icon size={14} aria-hidden="true" />
                  Создать макет
                </button>
              </div>
            ))}

            {rows.map((row) => {
              const item = itemOf(row.itemId);
              const title = design.title(row);
              return (
                <div
                  key={row.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white px-3 py-2"
                >
                  <span className="min-w-0 text-sm text-gray-700">
                    <span className="font-semibold text-gray-900">{title}</span>
                    {item && ` · ${positionLabel(item)}`}
                    <span className="mt-1 block">
                      <Needs design={design} layout={row} />
                    </span>
                  </span>
                  <span className="flex gap-1.5">
                    <button
                      onClick={() => setEditingId(row.id)}
                      className={link}
                    >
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
          </div>
        );
      })}

      {custom.length > 0 && (
        <CustomPrints
          orderId={orderId}
          folder={displayNumber}
          items={custom}
          rowsOf={(item) =>
            layouts.filter(
              (row) =>
                row.kind === 'custom' && itemOf(row.itemId)?.id === item.id,
            )
          }
          nameOf={nameOf}
          onRemove={(id) => removeMutation.mutate(id)}
          onToApproval={toApproval}
        />
      )}

      {small.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {small.map(({ design }) => (
            <button
              key={design.kind}
              onClick={() =>
                createMutation.mutate({ design, itemId: free?.id })
              }
              disabled={createMutation.isPending}
              className={link}
            >
              <design.Icon size={13} aria-hidden="true" />
              Собрать макет «{design.name}»
            </button>
          ))}
        </div>
      )}

      {editing && editingDesign && (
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
          <editingDesign.Editor
            key={editing.id}
            layout={editing}
            orderNumber={orderNumber}
            output={{ folder: displayNumber, name: nameOf(editing) }}
            item={editingItem}
            ask={
              <AskClientButton orderId={orderId} kind={editingDesign.kind} />
            }
            onClose={() => setEditingId(null)}
            onToApproval={(image) =>
              toApproval({
                item: editingItem,
                side: editingDesign.side,
                sheet: editingDesign.sheet,
                image,
                name: nameOf(editing),
              })
            }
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
}
