import { paymentState, type PayableOrder } from '../../utils/bulk-shipment';

/** Оплачен заказ или ждём деньги — до того, как его отправят. */
export function PaymentBadge({ order }: { order: PayableOrder }) {
  const { kind, due } = paymentState(order);
  const [text, cls] =
    kind === 'paid'
      ? ['Оплачен', 'bg-emerald-50 text-emerald-700 ring-emerald-200']
      : kind === 'rest'
        ? [`Остаток ${due.toLocaleString('ru-RU')} ₽`, 'bg-amber-50 text-amber-800 ring-amber-300']
        : ['Оплата не отмечена', 'bg-red-50 text-red-700 ring-red-200'];
  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-medium tabular-nums ring-1 ring-inset ${cls}`}
    >
      {text}
    </span>
  );
}
