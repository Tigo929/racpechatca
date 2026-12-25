import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { CheckCheck, Loader2, PackagePlus, Printer, X } from 'lucide-react';
import { ordersApi } from '../../api/orders';
import { ozonDeliveryApi, openPdf } from '../../api/ozonDelivery';
import { Modal } from '../ui/Modal';
import { PaymentBadge } from './PaymentBadge';
import { displayOrderNumber } from '../../utils/order-number';
import { ordersWord } from '../../utils/bulk-ship';
import { deliveryGap, paymentState } from '../../utils/bulk-shipment';
import { getErrorMessage } from '../../utils/get-error-message';
import type { OrderPhoto } from '../../types/index';

interface Props {
  selected: OrderPhoto[];
  onClear: () => void;
  /** Отгруженные уходят из выбора, остальные остаются — их видно и можно разобрать. */
  onFinished: (failedIds: string[]) => void;
}

type RowState =
  | { step: 'wait' | 'busy' | 'done' }
  | { step: 'failed' | 'skipped'; text: string };

const rub = (n: number) => `${n.toLocaleString('ru-RU')} ₽`;

/**
 * Полоса внизу экрана, пока выбраны готовые заказы с доставкой Ozon.
 *
 * Для каждого заказа выполняется ровно то же, что по одному в карточке:
 * «Оплачено полностью» и «Создать отправление». Идём по очереди отдельными
 * запросами: одно отправление — несколько обращений к Ozon, и десяток разом
 * не уложился бы в минуту, которую сервер даёт на ответ. Заодно виден ход.
 */
export function BulkShipmentBar({ selected, onClear, onFinished }: Props) {
  const qc = useQueryClient();
  // Снимок на момент открытия: список за окном обновляется, и отгруженные
  // заказы из него уходят, а в окне они должны остаться с результатом.
  const [rows, setRows] = useState<OrderPhoto[]>([]);
  const [paid, setPaid] = useState<Set<string>>(new Set());
  const [states, setStates] = useState<Record<string, RowState>>({});
  const [phase, setPhase] = useState<'closed' | 'review' | 'running' | 'finished'>('closed');

  const unpaidSelected = selected.filter((o) => paymentState(o).kind !== 'paid').length;

  const open = () => {
    setRows(selected);
    setPaid(new Set());
    setStates({});
    setPhase('review');
  };

  const isPaid = (o: OrderPhoto) => paymentState(o).kind === 'paid' || paid.has(o.id);
  const askPayment = rows.filter((o) => !deliveryGap(o) && paymentState(o).kind !== 'paid');
  const ready = rows.filter((o) => !deliveryGap(o) && isPaid(o));
  const doneIds = rows.filter((o) => states[o.id]?.step === 'done').map((o) => o.id);

  const togglePaid = (id: string) =>
    setPaid((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  /** Записать «Оплачено полностью», если сумма за это время не поменялась. */
  const markPaid = async (order: OrderPhoto) => {
    const fresh = await ordersApi.getById(order.id);
    const now = paymentState(fresh);
    if (now.kind === 'paid') return;
    if (now.due !== paymentState(order).due || fresh.totalOrder !== order.totalOrder) {
      throw new Error(`Сумма изменилась: не хватает ${rub(now.due)}. Проверьте оплату и повторите.`);
    }
    await ordersApi.update(order.id, { prepaidAmount: fresh.totalOrder });
  };

  const run = async () => {
    setPhase('running');
    const result: Record<string, RowState> = Object.fromEntries(
      ready.map((o) => [o.id, { step: 'wait' } as RowState]),
    );
    const put = (id: string, state: RowState) => {
      result[id] = state;
      setStates({ ...result });
    };
    setStates({ ...result });

    // Сначала все оплаты: если Ozon откажет на середине, отметки уже сохранены
    // и ставить их второй раз не придётся.
    for (const o of ready.filter((r) => paid.has(r.id))) {
      put(o.id, { step: 'busy' });
      try {
        await markPaid(o);
        put(o.id, { step: 'wait' });
      } catch (e) {
        put(o.id, { step: 'failed', text: getErrorMessage(e, 'Оплата не сохранилась') });
      }
    }

    let stop: string | null = null;
    for (const o of ready) {
      if (result[o.id].step === 'failed') continue;
      if (stop) {
        put(o.id, { step: 'skipped', text: stop });
        continue;
      }
      put(o.id, { step: 'busy' });
      try {
        await ozonDeliveryApi.create(o.id, {});
        put(o.id, { step: 'done' });
      } catch (e) {
        const text = getErrorMessage(e, 'Отправление не создано');
        put(o.id, { step: 'failed', text });
        // Кончились деньги на балансе — следующим Ozon откажет так же.
        if (/балансе/i.test(text)) stop = 'Не создавали: на балансе Ozon не хватает денег.';
      }
    }

    for (const key of ['orders', 'order', 'ozon-delivery']) {
      void qc.invalidateQueries({ queryKey: [key] });
    }
    setPhase('finished');
    onFinished(rows.filter((o) => result[o.id]?.step !== 'done').map((o) => o.id));
  };

  const labels = useMutation({
    mutationFn: () => ozonDeliveryApi.labels(doneIds),
    onSuccess: ({ blob, failed }) => {
      openPdf(blob);
      if (failed.length) toast(`Без этикетки: ${failed.join('; ')}`, { icon: '⚠️', duration: 10_000 });
    },
    onError: () => toast.error('Ozon ещё готовит этикетки — попробуйте через минуту', { duration: 8_000 }),
  });

  const running = phase === 'running';
  const finished = phase === 'finished';
  const processed = ready.filter((o) => ['done', 'failed', 'skipped'].includes(states[o.id]?.step)).length;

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
            {unpaidSelected > 0 && (
              <span className="block text-xs font-normal text-amber-300">без полной оплаты: {unpaidSelected}</span>
            )}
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
            onClick={open}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-blue-500 px-3.5 text-sm font-semibold text-white hover:bg-blue-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-300"
          >
            <PackagePlus size={14} aria-hidden="true" /> Создать отгрузки
          </button>
        </div>
      )}

      <Modal
        open={phase !== 'closed'}
        onClose={() => !running && setPhase('closed')}
        title={
          finished
            ? `Создано отгрузок: ${doneIds.length} из ${ready.length}`
            : running
              ? `Создаём отгрузки: ${processed} из ${ready.length}`
              : 'Создать отгрузки Ozon'
        }
      >
        <div className="space-y-4">
          {phase === 'review' && askPayment.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-gray-600">
                Отметьте, кто доплатил. Без полной оплаты отгрузка не создаётся.
              </p>
              <button
                type="button"
                onClick={() =>
                  setPaid(askPayment.every(isPaid) ? new Set() : new Set(askPayment.map((o) => o.id)))
                }
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-emerald-300 px-3 text-sm font-medium text-emerald-800 hover:bg-emerald-50"
              >
                <CheckCheck size={14} aria-hidden="true" />
                {askPayment.every(isPaid) ? 'Снять отметки' : 'Все доплатили'}
              </button>
            </div>
          )}

          <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200">
            {rows.map((o) => {
              const pay = paymentState(o);
              const gap = deliveryGap(o);
              const state = states[o.id];
              return (
                <li key={o.id} className="px-3 py-2.5">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="font-mono text-sm font-semibold text-indigo-700 tabular-nums">
                      {displayOrderNumber(o)}
                    </span>
                    <span className="text-sm text-gray-500 tabular-nums">{rub(o.totalOrder ?? 0)}</span>
                    <span className="ml-auto">
                      {state?.step === 'busy' ? (
                        <span className="inline-flex items-center gap-1 text-sm text-blue-700">
                          <Loader2 size={14} className="animate-spin" aria-hidden="true" /> создаём…
                        </span>
                      ) : state?.step === 'done' ? (
                        <span className="text-sm font-medium text-emerald-700">Отгрузка создана</span>
                      ) : state?.step === 'wait' ? (
                        <span className="text-sm text-gray-400">в очереди</span>
                      ) : state ? (
                        <span className="text-sm font-medium text-red-700">Не создана</span>
                      ) : running || finished ? (
                        <span className="text-sm text-gray-400">пропущен</span>
                      ) : (
                        <PaymentBadge order={o} />
                      )}
                    </span>
                  </div>
                  {gap && <p className="mt-1 text-sm text-red-700">{gap} — откройте заказ и впишите.</p>}
                  {state && 'text' in state && <p className="mt-1 text-sm text-red-700">{state.text}</p>}
                  {phase === 'review' && !gap && pay.kind !== 'paid' && (
                    <label className="mt-1.5 flex min-h-[36px] cursor-pointer items-center gap-2.5 rounded-lg bg-gray-50 px-2.5 text-sm text-gray-800 hover:bg-emerald-50">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-emerald-600"
                        checked={paid.has(o.id)}
                        onChange={() => togglePaid(o.id)}
                        aria-label={`Заказ ${displayOrderNumber(o)} оплачен полностью`}
                      />
                      <span>
                        {pay.kind === 'rest'
                          ? `Остаток ${rub(pay.due)} внесён`
                          : `Внесена вся сумма: предоплата ${rub(pay.asked)} и остаток ${rub(pay.due - pay.asked)}`}
                      </span>
                    </label>
                  )}
                </li>
              );
            })}
          </ul>

          {running && (
            <p className="text-sm text-gray-500">Не закрывайте страницу, пока идёт создание.</p>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2">
            {phase === 'review' && rows.length > ready.length && (
              <p className="w-full text-sm text-gray-500">
                Останутся в «Готов»: {ordersWord(rows.length - ready.length)}
              </p>
            )}
            {finished && doneIds.length > 0 && (
              <button
                type="button"
                onClick={() => labels.mutate()}
                disabled={labels.isPending}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
              >
                <Printer size={14} aria-hidden="true" />
                {labels.isPending ? 'Получаем…' : `Этикетки (${doneIds.length})`}
              </button>
            )}
            {!running && (
              <button
                type="button"
                onClick={() => setPhase('closed')}
                className="min-h-[44px] rounded-lg px-4 text-sm font-medium text-gray-600 hover:bg-gray-100"
              >
                {finished ? 'Закрыть' : 'Отмена'}
              </button>
            )}
            {!finished && (
              <button
                type="button"
                onClick={() => void run()}
                disabled={running || ready.length === 0}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                <PackagePlus size={14} aria-hidden="true" />
                {running ? 'Создаём…' : `Создать отгрузки: ${ready.length}`}
              </button>
            )}
          </div>
        </div>
      </Modal>
    </>
  );
}
