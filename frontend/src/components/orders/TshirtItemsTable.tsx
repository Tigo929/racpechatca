import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Plus, Pencil, Trash2, Check, X, ExternalLink } from 'lucide-react';
import { ordersApi } from '../../api/orders';
import { partnerSettingsApi } from '../../api/partnerSettings';
import { computePositionSettlement } from '../../utils/settlement';
import { isMarketplaceTshirt } from '../../utils/marketplace-tshirt';
import { tshirtColorLabel } from '../../utils/tshirt-color';
import { TEMPLATE_LABELS } from '../../utils/tshirt-template';
import { useAuth } from '../../context/useAuth';
import { usePersistentState } from '../../hooks/usePersistentState';
import {
  FREE_PRICE_HINT,
  CLIENT_ITEM_PRINT_NAME,
  basisPointsToRatePercent,
  payoutOf,
  ratePercentToBasisPoints,
  type PartnerPayout,
} from './freePresets';
import { PartnerPayoutPicker } from './PartnerPayoutPicker';
import { TemplateSelect } from './TemplateSelect';
import {
  TSHIRT_SIZE_LABELS,
  PRINT_LOCATION_LABELS,
  TSHIRT_COLORS,
} from '../../constants';
import type {
  ItemTshirt,
  ItemPhoto,
  OrderPhoto,
  EnumTshirtSize,
  EnumPrintLocation,
  TshirtTemplate,
} from '../../types/index';

interface Props { order: OrderPhoto }

const inputCls = 'w-full rounded border border-gray-200 px-2 py-1 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500';
const selectCls = inputCls;

type EditState = {
  color: string; size: EnumTshirtSize;
  printLocation: EnumPrintLocation;
  quantity: string; price: string;
  clientItem: boolean;
  designUrl: string;
  /** Нет в черновике, сохранённом до появления шаблонов. */
  template?: TshirtTemplate | null;
};

/**
 * Значения по умолчанию для новой позиции-футболки.
 *
 * Чёрная M за 1500 — то, что заказывают чаще всего. Умолчание, совпадающее
 * с типовым заказом, экономит четыре клика на каждой позиции; редкий случай
 * поправить всё равно придётся руками, но он редкий.
 */
const EMPTY: EditState = {
  color: 'Чёрный', size: 'M', printLocation: 'FRONT',
  quantity: '1', price: '1500', clientItem: false, designUrl: '',
};

type FreeState = {
  name: string;
  quantity: string;
  price: string;
  /** Как платим партнёру: не платим, доля от маржи или процент от суммы. */
  partnerPayout: PartnerPayout;
  /** Своя ставка в процентах; пусто — общая из настроек. */
  ratePercent: string;
};
// По умолчанию — печать на изделии заказчика (просьба владельца 30.11.2026).
const EMPTY_FREE: FreeState = {
  name: CLIENT_ITEM_PRINT_NAME,
  quantity: '1',
  price: '0',
  partnerPayout: 'MARGIN_SHARE',
  ratePercent: '',
};

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <tr className="border-b border-gray-50">
      <td className="px-3 py-2 text-xs text-gray-500 w-36">{label}</td>
      <td className="px-3 py-2 text-sm">{children}</td>
    </tr>
  );
}

/** Поля обычной футболочной позиции (фрагмент строк таблицы). */
function TshirtRows({ state, onChange, article }: {
  state: EditState; onChange: (s: EditState) => void;
  /** Артикул площадки: шаблон по умолчанию берётся из него. */
  article?: string | null;
}) {
  return (
    <>
      <Row label="Шаблон">
        <TemplateSelect className={selectCls} value={state.template} article={article}
          onChange={(choice) => onChange({ ...state, ...choice })} />
      </Row>
      <Row label="Цвет">
        <select className={selectCls} value={state.color} onChange={(e) => onChange({ ...state, color: e.target.value })}>
          {TSHIRT_COLORS.map((c) => <option key={c}>{c}</option>)}
        </select>
      </Row>
      <Row label="Размер">
        <select className={selectCls} value={state.size} onChange={(e) => onChange({ ...state, size: e.target.value as EnumTshirtSize })}>
          {Object.entries(TSHIRT_SIZE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </Row>
      <Row label="Место печати">
        <select className={selectCls} value={state.printLocation} onChange={(e) => onChange({ ...state, printLocation: e.target.value as EnumPrintLocation })}>
          {Object.entries(PRINT_LOCATION_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </Row>
      <Row label="Кол-во">
        <input type="number" min={1} className={inputCls} value={state.quantity} onChange={(e) => onChange({ ...state, quantity: e.target.value })} />
      </Row>
      <Row label="Цена ₽">
        <input type="number" min={0} className={inputCls} value={state.price} onChange={(e) => onChange({ ...state, price: e.target.value })} />
      </Row>
      <Row label="Ссылка на макет">
        <input className={inputCls} placeholder="https://… (нужна для отправки партнёру)"
          value={state.designUrl} onChange={(e) => onChange({ ...state, designUrl: e.target.value })} />
      </Row>
      <Row label="Только нанесение">
        <label className="flex items-center gap-2 cursor-pointer">
          <input type="checkbox" checked={state.clientItem} onChange={(e) => onChange({ ...state, clientItem: e.target.checked })} className="w-4 h-4 accent-amber-600" />
          <span className="text-sm text-gray-700">
            Футболку приносит клиент — заготовку не покупаем, склад не трогаем
          </span>
        </label>
      </Row>
    </>
  );
}

/** Поля свободной (произвольной) позиции. */
/**
 * Готовые названия для свободной позиции.
 *
 * Печать по изделию заказчика — постоянная работа, а не разовая: клиент
 * приносит своё, мы наносим принт. Позиции-футболки в таком заказе нет,
 * поэтому заводится она здесь. Название подставляет галочка ниже: набирать
 * его руками каждый раз значит рано или поздно написать иначе, а по нему
 * потом искать в отчётах.
 */
function FreeRows({ state, onChange }: { state: FreeState; onChange: (s: FreeState) => void }) {
  return (
    <>
      <Row label="Название">
        <input className={inputCls} placeholder="Кружка с принтом, баннер…" value={state.name}
          onChange={(e) => onChange({ ...state, name: e.target.value })} />
      </Row>
      <Row label="Кол-во">
        <input type="number" min={1} className={inputCls} value={state.quantity}
          onChange={(e) => onChange({ ...state, quantity: e.target.value })} />
      </Row>
      <Row label="Цена ₽ (итог)">
        <input type="number" min={0} className={inputCls} value={state.price}
          onChange={(e) => onChange({ ...state, price: e.target.value })} />
        {/* Подпись не украшение: поле выглядит как цена за штуку, а это
            итог. При количестве 3 и цене 900 в заказ уйдёт 900, не 2700. */}
        <p className="mt-1 text-xs text-gray-500">
          {FREE_PRICE_HINT}
        </p>
      </Row>
      <Row label="Партнёру">
        <PartnerPayoutPicker
          itemName={state.name}
          value={state.partnerPayout}
          onChange={(value, presetName) =>
            onChange({
              ...state,
              partnerPayout: value,
              // Название подставляем только в пустое поле: затирать
              // написанное человеком нельзя.
              name:
                presetName && !state.name.trim() ? presetName : state.name,
            })
          }
          ratePercent={state.ratePercent}
          onRateChange={(ratePercent) => onChange({ ...state, ratePercent })}
        />
      </Row>
    </>
  );
}

/**
 * Разбор денег по одной позиции: из чего сложилась цена и что остаётся мне.
 *
 * Раньше прибыль была видна только итогом по заказу — понять, что приносит
 * конкретная строка, было нечем. На «только нанесении» это особенно заметно:
 * заготовку покупает клиент, и делится ровно работа печати, а не изделие.
 */
function PositionMoney({
  item, rateBasisPoints,
}: {
  item: ItemTshirt;
  rateBasisPoints: number;
}) {
  const s = computePositionSettlement(item, rateBasisPoints);
  const money = (v: number) => `${v.toLocaleString('ru-RU')} ₽`;

  const line = (label: string, value: string, tone?: 'muted' | 'strong') => (
    <div
      key={label}
      className={`flex justify-between gap-3 ${
        tone === 'strong'
          ? 'font-semibold text-gray-900'
          : tone === 'muted'
            ? 'text-gray-400'
            : 'text-gray-500'
      }`}
    >
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );

  return (
    <div className="mx-3 mb-3 rounded-lg border border-gray-100 bg-gray-50/70 p-3 text-xs space-y-1">
      {line('Выручка позиции', money(item.pricePosition))}
      {item.designCost > 0 && line('− дизайн (мой)', money(item.designCost))}
      {/*
        Материалы — термоперенос и заготовка — из разбора убраны: они
        занимали половину блока, а решение по ним не принимается здесь.
        Их цена задаётся в настройках и одинакова для всех позиций.
        Остаётся то, ради чего в блок и смотрят: сколько ушло партнёру
        и сколько осталось нам.
      */}
      {line('Делимая маржа', money(s.margin))}
      {line(`Партнёру (${rateBasisPoints / 100}% + материалы)`, money(s.reward))}
      <div className="border-t border-gray-200 pt-1 mt-1">
        {line('Моя прибыль', money(s.ownerProfit), 'strong')}
      </div>
    </div>
  );
}

export function TshirtItemsTable({ order }: Props) {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';

  // Ставка партнёра нужна для разбора по позиции. Спрашиваем только у админа:
  // исполнителю и менеджеру чужая маржа не показывается.
  const { data: partnerSettings } = useQuery({
    queryKey: ['partner-settings'],
    queryFn: partnerSettingsApi.get,
    enabled: isAdmin && (order.tshirtItems?.length ?? 0) > 0,
    staleTime: 60_000,
  });
  const qc = useQueryClient();

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editState, setEditState] = useState<EditState>(EMPTY);

  const [adding, setAdding] = useState(false);
  const [addFree, setAddFree] = useState(false);
  // Недобавленная позиция не пропадает при уходе с карточки заказа.
  const [newItem, setNewItem] = usePersistentState<EditState>(
    `order-new-tshirt-${order.id}`,
    EMPTY,
  );
  const [newFreeItem, setNewFreeItem] = useState<FreeState>(EMPTY_FREE);

  const [editingFreeId, setEditingFreeId] = useState<string | null>(null);
  const [editFreeState, setEditFreeState] = useState<FreeState>(EMPTY_FREE);

  const invalidate = (updated: OrderPhoto) => {
    qc.setQueryData(['order', order.id], updated);
    qc.invalidateQueries({ queryKey: ['orders'] });
    // Текст просьбы клиенту собран по шаблону — он мог смениться.
    qc.invalidateQueries({ queryKey: ['layout-ask', order.id] });
  };

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: object }) =>
      ordersApi.updateTshirtItem(id, data as Parameters<typeof ordersApi.updateTshirtItem>[1]),
    onSuccess: (u) => { invalidate(u); setEditingId(null); toast.success('Позиция обновлена'); },
    onError: () => toast.error('Ошибка обновления'),
  });

  const deleteMutation = useMutation({
    mutationFn: ordersApi.deleteTshirtItem,
    onSuccess: (u) => { invalidate(u); toast.success('Позиция удалена'); },
    onError: () => toast.error('Ошибка удаления'),
  });

  const addMutation = useMutation({
    mutationFn: (data: object) =>
      ordersApi.addTshirtItem(order.id, data as Parameters<typeof ordersApi.addTshirtItem>[1]),
    onSuccess: (u) => { invalidate(u); closeAdd(); toast.success('Позиция добавлена'); },
    onError: () => toast.error('Ошибка добавления'),
  });

  const addFreeMutation = useMutation({
    mutationFn: (data: Parameters<typeof ordersApi.addItem>[1]) => ordersApi.addItem(order.id, data),
    onSuccess: (u) => { invalidate(u); closeAdd(); toast.success('Позиция добавлена'); },
    onError: () => toast.error('Ошибка добавления'),
  });

  const updateFreeMutation = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Parameters<typeof ordersApi.updateItem>[1] }) =>
      ordersApi.updateItem(id, data),
    onSuccess: (u) => { invalidate(u); setEditingFreeId(null); toast.success('Позиция обновлена'); },
    onError: () => toast.error('Ошибка обновления'),
  });

  const deleteFreeMutation = useMutation({
    mutationFn: ordersApi.deleteItem,
    onSuccess: (u) => { invalidate(u); toast.success('Позиция удалена'); },
    onError: () => toast.error('Ошибка удаления'),
  });

  const closeAdd = () => {
    setAdding(false);
    setAddFree(false);
    setNewItem(EMPTY);
    setNewFreeItem(EMPTY_FREE);
  };

  const handleAdd = () => {
    if (addFree) {
      if (!newFreeItem.name.trim()) { toast.error('Укажите название позиции'); return; }
      addFreeMutation.mutate({
        formatPaper: newFreeItem.name.trim(),
        typePaper: 'GLOSS',
        quantity: Number(newFreeItem.quantity) || 1,
        price: Number(newFreeItem.price) || 0,
        isFreePrice: true,
        partnerPayout: newFreeItem.partnerPayout,
        partnerRateBasisPoints: ratePercentToBasisPoints(
          newFreeItem.ratePercent,
        ),
      });
    } else {
      addMutation.mutate(toPayload(newItem));
    }
  };

  const saveFreeEdit = (item: ItemPhoto) => {
    if (!editFreeState.name.trim()) { toast.error('Укажите название позиции'); return; }
    updateFreeMutation.mutate({
      id: item.id,
      data: {
        formatPaper: editFreeState.name.trim(),
        quantity: Number(editFreeState.quantity) || 1,
        price: Number(editFreeState.price) || 0,
        partnerPayout: editFreeState.partnerPayout,
        partnerRateBasisPoints: ratePercentToBasisPoints(
          editFreeState.ratePercent,
        ),
      },
    });
  };

  const startEdit = (item: ItemTshirt) => {
    setEditingId(item.id);
    setEditState({
      // «Чёрная» из старых заявок с сайта: такого пункта в списке нет, и он
      // показывал бы первый — «Белый».
      color: tshirtColorLabel(item.color), size: item.size, printLocation: item.printLocation,
      quantity: String(item.quantity), price: String(item.price),
      clientItem: item.clientItem ?? false,
      designUrl: item.designUrl ?? '',
      template: item.template ?? null,
    });
  };

  const toPayload = (s: EditState) => ({
    color: s.color, size: s.size, printLocation: s.printLocation,
    quantity: Number(s.quantity), price: Number(s.price),
    clientItem: s.clientItem,
    designUrl: s.designUrl.trim() || undefined,
    template: s.template ?? null,
  });

  // Разработка дизайна — полноценная позиция состава: входит в чек клиента,
  // поэтому и показываем её в списке, и считаем в итоге по позициям.
  const designCost = order.designDevelopmentCost ?? 0;

  const totalPositions =
    order.tshirtItems.reduce((s, i) => s + (i.pricePosition ?? 0), 0) +
    order.items.reduce((s, i) => s + (i.pricePosition ?? 0), 0) +
    designCost;

  const addPending = addMutation.isPending || addFreeMutation.isPending;

  return (
    <div>
      {/* Ссылки на переписку здесь нет намеренно: она уже есть выше, в блоке
          «Связь с клиентом», под своей подписью и с нужным действием для
          каждой площадки. Вторая такая же кнопка над позициями заставляла
          человека выбирать между двумя одинаковыми — а выбирать не из чего. */}

      <div className="flex items-center justify-between mb-3">
        <h3 className="text-sm font-semibold text-gray-700">
          Позиции ({order.tshirtItems.length + order.items.length})
        </h3>
        {isAdmin && !adding && (
          <button onClick={() => setAdding(true)}
            className="flex items-center gap-1 text-sm text-amber-700 hover:text-amber-900 font-medium">
            <Plus size={14} /> Добавить
          </button>
        )}
      </div>

      <div className="space-y-3">
        {/* Футболочные позиции */}
        {order.tshirtItems.map((item, idx) => (
          <div key={item.id} className="border border-gray-100 rounded-xl overflow-hidden">
            <div className="flex items-center justify-between px-4 py-2 bg-gray-50 border-b border-gray-100">
              <span className="text-sm font-medium text-gray-700 flex items-center gap-2">
                #{idx + 1} — {item.color}, {TSHIRT_SIZE_LABELS[item.size]}
                {item.clientItem && (
                  <span
                    title="Футболку приносит клиент — заготовку не покупаем и склад не трогаем"
                    className="text-xs px-1.5 py-0.5 rounded bg-violet-100 text-violet-700 font-medium"
                  >
                    Только нанесение
                  </span>
                )}
              </span>
              {isAdmin && (
                <div className="flex gap-1">
                  {editingId === item.id ? (
                    <>
                      <button onClick={() => updateMutation.mutate({ id: item.id, data: toPayload(editState) })}
                        disabled={updateMutation.isPending}
                        className="p-1 text-green-600 hover:text-green-800"><Check size={14} /></button>
                      <button onClick={() => setEditingId(null)}
                        className="p-1 text-gray-400 hover:text-gray-600"><X size={14} /></button>
                    </>
                  ) : (
                    <>
                      <button onClick={() => startEdit(item)} className="p-1 text-gray-400 hover:text-indigo-600"><Pencil size={13} /></button>
                      <button onClick={() => deleteMutation.mutate(item.id)} disabled={deleteMutation.isPending}
                        className="p-1 text-gray-400 hover:text-red-500"><Trash2 size={13} /></button>
                    </>
                  )}
                </div>
              )}
            </div>

            {isAdmin && editingId === item.id ? (
              <div className="p-3">
                <table className="w-full text-sm border border-gray-100 rounded-lg overflow-hidden bg-white">
                  <tbody><TshirtRows state={editState} onChange={setEditState} article={item.marketplaceArticle} /></tbody>
                </table>
              </div>
            ) : (
              <table className="w-full text-sm">
                <tbody>
                  {/* Артикул площадки: по нему позицию находят в кабинете
                      Ozon, и из него же выведены цвет, размер и принт.
                      Показываем как есть — его сверяют глазами. */}
                  {item.marketplaceArticle && (
                    <Row label="Артикул">
                      <span className="font-mono text-sm text-gray-800">
                        {item.marketplaceArticle}
                      </span>
                    </Row>
                  )}
                  {item.template && (
                    <Row label="Шаблон">{TEMPLATE_LABELS[item.template]}</Row>
                  )}
                  <Row label="Место печати">{PRINT_LOCATION_LABELS[item.printLocation]}</Row>
                  <Row label="Количество">{item.quantity} шт.</Row>
                  {item.designUrl && (
                    <Row label="Макет">
                      <a href={item.designUrl} target="_blank" rel="noopener noreferrer"
                        className="text-indigo-600 hover:text-indigo-800 underline break-all inline-flex items-center gap-1">
                        {item.designUrl.length > 60 ? item.designUrl.slice(0, 60) + '…' : item.designUrl}
                        <ExternalLink size={11} className="shrink-0" aria-hidden="true" />
                      </a>
                    </Row>
                  )}
                  {isAdmin && <Row label="Цена за шт.">{item.price.toLocaleString()} ₽</Row>}
                  {isAdmin && <Row label="Итого"><span className="font-semibold">{item.pricePosition.toLocaleString()} ₽</span></Row>}
                </tbody>
              </table>
            )}

            {/* У футболки с маркетплейса разбора денег нет: их считает площадка. */}
            {isAdmin && partnerSettings && !isMarketplaceTshirt(order) && editingId !== item.id && (
              <PositionMoney
                item={item}
                rateBasisPoints={partnerSettings.partnerRateBasisPoints}
              />
            )}
          </div>
        ))}

        {/* Свободные позиции (произвольная цена) */}
        {order.items.map((item) => (
          <div key={item.id} className="border border-gray-100 rounded-xl overflow-hidden">
            <div className="flex items-center justify-between px-4 py-2 bg-amber-50/60 border-b border-gray-100">
              <span className="text-sm font-medium text-gray-700 flex items-center gap-2">
                {item.formatPaper}
                <span className="text-xs px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 font-medium">свободная цена</span>
              </span>
              {isAdmin && (
                <div className="flex gap-1">
                  {editingFreeId === item.id ? (
                    <>
                      <button onClick={() => saveFreeEdit(item)} disabled={updateFreeMutation.isPending}
                        className="p-1 text-green-600 hover:text-green-800"><Check size={14} /></button>
                      <button onClick={() => setEditingFreeId(null)}
                        className="p-1 text-gray-400 hover:text-gray-600"><X size={14} /></button>
                    </>
                  ) : (
                    <>
                      <button onClick={() => { setEditingFreeId(item.id); setEditFreeState({ name: item.formatPaper, quantity: String(item.quantity), price: String(item.price), partnerPayout: payoutOf(item), ratePercent: basisPointsToRatePercent(item.partnerRateBasisPoints) }); }}
                        className="p-1 text-gray-400 hover:text-indigo-600"><Pencil size={13} /></button>
                      <button onClick={() => deleteFreeMutation.mutate(item.id)} disabled={deleteFreeMutation.isPending}
                        className="p-1 text-gray-400 hover:text-red-500"><Trash2 size={13} /></button>
                    </>
                  )}
                </div>
              )}
            </div>

            {isAdmin && editingFreeId === item.id ? (
              <div className="p-3">
                <table className="w-full text-sm border border-gray-100 rounded-lg overflow-hidden bg-white">
                  <tbody><FreeRows state={editFreeState} onChange={setEditFreeState} /></tbody>
                </table>
              </div>
            ) : (
              <table className="w-full text-sm">
                <tbody>
                  <Row label="Количество">{item.quantity} шт.</Row>
                  {isAdmin && <Row label="Итого"><span className="font-semibold">{item.pricePosition.toLocaleString()} ₽</span></Row>}
                </tbody>
              </table>
            )}
          </div>
        ))}

        {/* Форма добавления — чекбокс «свободная цена» как первое поле позиции */}
        {isAdmin && adding && (
          <div className="border border-amber-100 rounded-xl overflow-hidden bg-amber-50 p-3">
            <table className="w-full text-sm border border-gray-100 rounded-lg overflow-hidden bg-white mb-2">
              <tbody>
                <Row label="Тип позиции">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={addFree} onChange={(e) => setAddFree(e.target.checked)} className="w-4 h-4 accent-amber-600" />
                    <span className="text-sm text-gray-700">Свободная цена — произвольная позиция (название и цена)</span>
                  </label>
                </Row>
                {addFree
                  ? <FreeRows state={newFreeItem} onChange={setNewFreeItem} />
                  : <TshirtRows state={newItem} onChange={setNewItem} />}
              </tbody>
            </table>
            <div className="flex gap-2">
              <button onClick={handleAdd} disabled={addPending}
                className="flex items-center gap-1 px-3 py-1.5 bg-amber-600 text-white text-sm rounded-lg hover:bg-amber-700 disabled:opacity-50">
                <Check size={13} /> {addPending ? 'Добавляем...' : 'Добавить'}
              </button>
              <button onClick={closeAdd}
                className="flex items-center gap-1 px-3 py-1.5 bg-gray-100 text-gray-600 text-sm rounded-lg hover:bg-gray-200">
                <X size={13} /> Отмена
              </button>
            </div>
          </div>
        )}

        {designCost > 0 && (
          <div className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg border border-gray-100 bg-gray-50">
            <span className="text-sm text-gray-700">Разработка дизайна</span>
            {isAdmin && (
              <span className="text-sm font-semibold tabular-nums">
                {designCost.toLocaleString()} ₽
              </span>
            )}
          </div>
        )}

        {isAdmin && (order.tshirtItems.length > 0 || order.items.length > 0 || designCost > 0) && (
          <div className="flex justify-end px-2 py-1 text-sm">
            <span className="text-gray-500 mr-2">Итого по позициям</span>
            <span className="font-semibold">{totalPositions.toLocaleString()} ₽</span>
          </div>
        )}
      </div>
    </div>
  );
}
