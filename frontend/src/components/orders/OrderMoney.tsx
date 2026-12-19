import type { ReactNode } from 'react';
import { useOrderMoney } from '../../hooks/useOrderMoney';
import type { OrderPhoto } from '../../types/index';
import type { MoneyLine, OrderMoney } from '../../utils/order-money';

/** Пробел перед «₽» неразрывный: знак не должен уезжать на новую строку. */
const rub = (value: number) =>
  `${value < 0 ? '− ' : ''}${Math.abs(value).toLocaleString('ru-RU')}\u00A0₽`;

const profitColor = (value: number) =>
  value >= 0 ? 'text-emerald-700' : 'text-red-600';

/** «холсты 1 096 ₽ + дизайн 500 ₽» — откуда взялась прибыль. */
function partsText(parts: MoneyLine[]): string {
  return parts
    .map((part, i) => {
      const sign = part.value < 0 ? '− ' : i > 0 ? '+ ' : '';
      return `${sign}${part.label} ${rub(Math.abs(part.value))}`;
    })
    .join(' ');
}

/** Три числа вверху карточки: они же — итоги подробного расчёта внизу. */
export function OrderMoneySummary({ order }: { order: OrderPhoto }) {
  const money = useOrderMoney(order);
  if (!money) return null;
  return (
    <div className="sm:col-span-2 lg:col-span-3 rounded-xl border border-cyan-100 bg-cyan-50/50 p-3 text-sm">
      <div className="grid grid-cols-3 gap-3">
        <div>
          <p className="text-xs text-gray-500">Клиент платит</p>
          <p className="font-semibold text-gray-900">{rub(money.clientTotal)}</p>
        </div>
        <div>
          <p className="text-xs text-gray-500">Отдаю</p>
          <p className="font-semibold text-gray-900">{rub(money.paidTotal)}</p>
        </div>
        <div>
          <p className="text-xs text-gray-500">Моя прибыль</p>
          <p className={`font-semibold ${profitColor(money.profit)}`}>
            {rub(money.profit)}
          </p>
        </div>
      </div>
      {money.parts.length > 1 && (
        <p className="mt-2 text-xs text-gray-500">
          В прибыли: {partsText(money.parts)}
        </p>
      )}
    </div>
  );
}

function Section({
  title,
  total,
  lines,
}: {
  title: string;
  total: number;
  lines: MoneyLine[];
}) {
  return (
    <div className="space-y-1">
      <div className="flex justify-between gap-3 font-semibold text-gray-900">
        <span>{title}</span>
        <span className="tabular-nums">{rub(total)}</span>
      </div>
      <div className="space-y-1 border-l-2 border-gray-100 pl-3">
        {lines.map((line) => (
          <div key={line.label} className="flex justify-between gap-3 text-gray-600">
            <span>{line.label}</span>
            <span className="whitespace-nowrap tabular-nums">{rub(line.value)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Расчёт по заказу в три шага: клиент платит → отдаю → остаётся мне.
 *
 * Каждая строка стоит внутри своей суммы, поэтому числа складываются на
 * глаз. Дизайн раньше стоял отдельно, под «Должен производству», и казалось,
 * что в прибыль он не входит (19.12.2026, заказ 182).
 */
export function OrderMoneyReport({
  money,
  footnote,
}: {
  money: OrderMoney;
  footnote?: ReactNode;
}) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4 text-sm space-y-3">
      <Section title="Клиент платит" total={money.clientTotal} lines={money.income} />
      <Section title="Отдаю" total={money.paidTotal} lines={money.costs} />
      <div className="border-t border-gray-200 pt-3">
        <div
          className={`flex justify-between gap-3 text-base font-bold ${profitColor(money.profit)}`}
        >
          <span>Моя прибыль</span>
          <span className="tabular-nums">{rub(money.profit)}</span>
        </div>
        {money.parts.length > 1 && (
          <p className="mt-0.5 text-xs text-gray-500">{partsText(money.parts)}</p>
        )}
        {money.notes.map((note) => (
          <p key={note} className="mt-1 text-xs text-gray-500">
            {note}
          </p>
        ))}
        {footnote}
      </div>
    </div>
  );
}

/** Подробный расчёт под позициями — одинаковый для фото, футболок и холстов. */
export function OrderMoneyDetails({ order }: { order: OrderPhoto }) {
  const money = useOrderMoney(order);
  if (!money) return null;
  return (
    <OrderMoneyReport
      money={money}
      footnote={
        /* Минус называем словами: красная цифра со знаком читается как
           заработок, и заказ уходит ниже себестоимости. */
        money.profit < 0 && (
          <p className="mt-2 rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs font-medium text-red-700">
            Заказ в минус: отдадите на {rub(Math.abs(money.profit))} больше, чем
            получите с клиента.
          </p>
        )
      }
    />
  );
}
