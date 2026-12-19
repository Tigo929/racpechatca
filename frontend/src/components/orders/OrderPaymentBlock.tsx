import type { OrderPhoto, UpdateOrderDto } from '../../types/index';
import { computePrepayment, halfOf } from '../../utils/prepayment';

const rub = (value: number) => `${value.toLocaleString('ru-RU')} ₽`;

/**
 * Оплата в карточке: сумма, предоплата и остаток.
 *
 * Предоплата — записанная руками, а без записи — та, что назвали клиенту
 * в счёте. Допы её не меняют, растёт только остаток (19.12.2026: в счёте
 * 500 из 1 000, заказ вырос до 1 500 — показывали «внёс 750»).
 */
export function OrderPaymentBlock({
  order,
  pending,
  onUpdate,
}: {
  order: OrderPhoto;
  pending: boolean;
  onUpdate: (dto: UpdateOrderDto) => void;
}) {
  const total = order.totalOrder ?? 0;
  const { prepaid, balanceDue, recorded } = computePrepayment(
    total,
    order.prepaidAmount,
    order.prepayAsked,
  );
  const asked = !recorded && order.prepayAsked === prepaid;
  const closed = order.status === 'PAID' || order.status === 'COMPLETED';
  const half = halfOf(total);
  const label = recorded
    ? 'Предоплата внесена'
    : !asked
      ? 'Предоплата (ориентир 50%)'
      : order.prepayAskedAt
        ? 'Предоплата по счёту'
        : 'Предоплата (зафиксирована)';

  return (
    <div className="rounded-xl border border-gray-200 bg-gray-50/60 p-3 space-y-1.5 text-sm">
      <div className="flex items-center justify-between">
        <span className="text-gray-500">Сумма заказа</span>
        <span className="text-xl font-bold text-gray-900">{rub(total)}</span>
      </div>
      <div className="flex items-center justify-between">
        <span className="text-gray-500">{label}</span>
        <span
          className={`font-semibold ${recorded ? 'text-emerald-700' : asked ? 'text-gray-900' : 'text-gray-400'}`}
        >
          {rub(prepaid)}
        </span>
      </div>
      <div className="flex items-center justify-between">
        <span className="text-gray-500">
          {balanceDue < 0 ? 'К возврату клиенту' : 'Остаток к доплате'}
        </span>
        <span
          className={`font-semibold ${
            balanceDue < 0
              ? 'text-red-600'
              : balanceDue === 0
                ? 'text-emerald-700'
                : 'text-gray-900'
          }`}
        >
          {balanceDue === 0 ? 'оплачен полностью' : rub(Math.abs(balanceDue))}
        </span>
      </div>
      {!recorded && !closed && total > 0 && (
        <div className="space-y-2 pt-1">
          <p
            className={
              order.status === 'READY'
                ? 'text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2'
                : 'text-xs text-gray-500'
            }
          >
            {asked
              ? 'От допов эта сумма не меняется, растёт только остаток. Пришли ли деньги, CRM не знает — отметьте.'
              : 'Счёт клиенту ещё не отправляли. После отправки сумма зафиксируется и от допов расти не будет.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={pending}
              onClick={() => onUpdate({ prepaidAmount: prepaid })}
              className="rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-50 disabled:opacity-60"
            >
              Клиент внёс {rub(prepaid)}
            </button>
            {asked && prepaid !== half && (
              <button
                type="button"
                disabled={pending}
                onClick={() => onUpdate({ recalcPrepay: true })}
                title="Предоплата станет половиной нынешней суммы. Отправьте клиенту новое подтверждение."
                className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-100 disabled:opacity-60"
              >
                Ещё не платил — пересчитать на {rub(half)}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
