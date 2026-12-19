import type { ReactNode } from 'react';
import { useCanvasMoney } from '../../hooks/useCanvasMoney';
import type { OrderPhoto } from '../../types/index';
import type { CanvasMoney } from '../../utils/canvas-money';

const rub = (value: number) =>
  `${value < 0 ? '−' : ''}${Math.abs(value).toLocaleString('ru-RU')} ₽`;

const profitColor = (value: number) =>
  value >= 0 ? 'text-emerald-700' : 'text-red-600';

/** «холсты 1 096 ₽ + дизайн 500 ₽» — откуда взялась прибыль. */
function partsText(money: CanvasMoney): string {
  return money.profitParts
    .map((part, i) => {
      const sign = part.value < 0 ? '− ' : i > 0 ? '+ ' : '';
      return `${sign}${part.label} ${rub(Math.abs(part.value))}`;
    })
    .join(' ');
}

/** Три числа вверху карточки: они же — итоги подробного расчёта внизу. */
export function CanvasMoneySummary({ order }: { order: OrderPhoto }) {
  const money = useCanvasMoney(order);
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
      {money.profitParts.length > 1 && (
        <p className="mt-2 text-xs text-gray-500">В прибыли: {partsText(money)}</p>
      )}
    </div>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 text-gray-600">
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

function Section({
  title,
  total,
  children,
}: {
  title: string;
  total: number;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1">
      <div className="flex justify-between gap-3 font-semibold text-gray-900">
        <span>{title}</span>
        <span className="tabular-nums">{rub(total)}</span>
      </div>
      <div className="space-y-1 border-l-2 border-gray-100 pl-3">{children}</div>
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
export function CanvasMoneyReport({
  money,
  footnote,
}: {
  money: CanvasMoney;
  footnote?: ReactNode;
}) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4 text-sm space-y-3">
      <Section title="Клиент платит" total={money.clientTotal}>
        <Line label="Холсты" value={rub(money.canvases)} />
        {money.design > 0 && (
          <Line label="Разработка дизайна" value={rub(money.design)} />
        )}
        {money.urgency > 0 && <Line label="Срочность" value={rub(money.urgency)} />}
        {money.extra > 0 && (
          <Line label="Свободные позиции" value={rub(money.extra)} />
        )}
        {money.deliveryCharged > 0 && (
          <Line label="Доставка" value={rub(money.deliveryCharged)} />
        )}
        {money.discount > 0 && (
          <Line label="Скидка клиенту" value={`− ${rub(money.discount)}`} />
        )}
      </Section>

      <Section title="Отдаю" total={money.paidTotal}>
        <Line label="Подрядчику за холсты" value={rub(money.canvasesCost)} />
        {money.deliveryPaid > 0 && (
          <Line
            label={
              money.byContractor
                ? 'Подрядчику за доставку'
                : 'Перевозчику за доставку'
            }
            value={rub(money.deliveryPaid)}
          />
        )}
      </Section>

      <div className="border-t border-gray-200 pt-3">
        <div
          className={`flex justify-between gap-3 text-base font-bold ${profitColor(money.profit)}`}
        >
          <span>Моя прибыль</span>
          <span className="tabular-nums">{rub(money.profit)}</span>
        </div>
        {money.profitParts.length > 1 && (
          <p className="mt-0.5 text-xs text-gray-500">{partsText(money)}</p>
        )}
        {footnote}
      </div>
    </div>
  );
}
