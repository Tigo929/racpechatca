import { useState, type KeyboardEvent, type ReactNode } from 'react';
import type { ProductKey, ProductRow, ProductTotals, ThreeProducts } from '../../types/three-products';
import { formatCount, formatMoney, formatPeriod } from './analytics-view';
import {
  changePercent,
  dayLabel,
  DAY_METRICS,
  fewLeads,
  formatTenth,
  hasFreeClicks,
  ordersWord,
  PRODUCTS,
  resultVerdict,
  sharedMax,
  type DayMetric,
  type ResultTone,
} from './three-products-view';
import { Card, Notice, TableWrap, Td, Th, Tile } from './ui';

/**
 * Экран «Три товара»: фото, холсты и футболки рядом — от рекламы до прибыли.
 * Деньги посчитаны на сервере (computeProductPerformance); здесь только
 * подписи, график и раскраска.
 */

const TONE: Record<ResultTone, string> = {
  red: 'bg-rose-50 text-rose-700 border-rose-200',
  amber: 'bg-amber-50 text-amber-800 border-amber-200',
  green: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  gray: 'bg-gray-50 text-gray-500 border-gray-200',
};

const money = (v: number) => (v < 0 ? 'text-rose-700' : 'text-gray-900');

function ProductName({ k }: { k: ProductKey }) {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: PRODUCTS[k].color }} />
      {PRODUCTS[k].label}
    </span>
  );
}

function Line({ label, value, note }: { label: string; value: ReactNode; note?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5 border-b border-gray-50 last:border-0">
      <dt className="text-gray-500">{label}</dt>
      <dd className="text-right tabular-nums text-gray-900 font-medium">
        {value}
        {note && <span className="block text-[11px] font-normal text-gray-500">{note}</span>}
      </dd>
    </div>
  );
}

function ProductCard({ row }: { row: ProductRow }) {
  const t = row.totals;
  const v = resultVerdict(t);
  return (
    <section className="bg-white border border-gray-200 rounded-xl px-4 sm:px-5 py-4 min-w-0" aria-label={PRODUCTS[row.key].label}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold text-gray-900">
          <ProductName k={row.key} />
        </h2>
        <span className={`inline-block border rounded-md px-1.5 py-0.5 text-[11px] font-medium ${TONE[v.tone]}`}>{v.text}</span>
      </div>
      <div className="grid grid-cols-2 gap-3 mt-3 pb-3 border-b border-gray-100">
        <div>
          <div className="text-xs text-gray-500">После рекламы сейчас</div>
          <div className={`text-2xl font-semibold mt-0.5 ${money(t.resultNow)}`}>{formatMoney(t.resultNow)}</div>
        </div>
        <div>
          <div className="text-xs text-gray-500">Если оплатят все</div>
          <div className={`text-2xl font-semibold mt-0.5 ${money(t.resultIfAllPaid)}`}>{formatMoney(t.resultIfAllPaid)}</div>
        </div>
      </div>
      <dl className="text-sm mt-1.5">
        <Line label="Реклама" value={formatMoney(t.spend)} />
        <Line label="Переходы" value={formatCount(t.clicks)} note={t.costPerClick !== null ? `${formatMoney(t.costPerClick)} за переход` : undefined} />
        <Line label="Заявки" value={formatCount(t.leads)} note={t.costPerLead !== null ? `${formatMoney(t.costPerLead)} за заявку` : undefined} />
        <Line label="Оплачено" value={formatCount(t.paidOrders)} note={t.waitingOrders ? `ещё ждём ${formatCount(t.waitingOrders)} ${ordersWord(t.waitingOrders)}` : undefined} />
        <Line label="Прибыль заказов" value={formatMoney(t.profitPaid)} note={t.profitWaiting ? `ещё придёт ${formatMoney(t.profitWaiting)}` : undefined} />
      </dl>
      {(t.deletedLeads > 0 || t.withoutCogs > 0) && (
        <p className="text-[11px] text-gray-500 mt-2">
          {t.deletedLeads > 0 && `Удалённых из CRM заявок с рекламы: ${formatCount(t.deletedLeads)}. `}
          {t.withoutCogs > 0 && `Заказов без цены подрядчика: ${formatCount(t.withoutCogs)}, в прибыль они не вошли.`}
        </p>
      )}
    </section>
  );
}

const PLOT_HEIGHT = 'h-32';

function DayBars({ row, metric, max, changeDate, today }: { row: ProductRow; metric: DayMetric; max: number; changeDate: string; today: string }) {
  const [active, setActive] = useState<number | null>(null);
  const def = DAY_METRICS.find((m) => m.key === metric) ?? DAY_METRICS[0];
  const { days } = row;
  const n = days.length;
  const total = days.reduce((s, d) => s + d[metric], 0);
  const changeAt = days.findIndex((d) => d.date === changeDate);
  const center = (i: number) => `${((i + 0.5) / n) * 100}%`;
  const labelEvery = Math.max(1, Math.ceil(n / 5));
  const shown = active !== null && active < n ? days[active] : null;

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const from = active ?? n - 1;
    setActive(Math.min(n - 1, Math.max(0, from + (e.key === 'ArrowLeft' ? -1 : 1))));
  };

  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <h3 className="font-medium text-gray-900">
          <ProductName k={row.key} />
        </h3>
        <span className="text-xs text-gray-500 tabular-nums">
          всего <span className="font-semibold text-gray-800">{def.format(total)}</span>
        </span>
      </div>
      <div className="flex mt-3">
        <div aria-hidden="true" className={`relative ${PLOT_HEIGHT} w-11 shrink-0 text-[10px] text-gray-500 tabular-nums`}>
          {[1, 0.5, 0].map((f) => (
            <span key={f} className="absolute right-2 translate-y-1/2" style={{ bottom: `${f * 100}%` }}>
              {formatCount(max * f)}
            </span>
          ))}
        </div>
        <div className="relative flex-1 min-w-0">
          <div
            role="group"
            tabIndex={0}
            aria-label={`${PRODUCTS[row.key].label}: ${def.label.toLowerCase()} по дням, всего ${def.format(total)}. Стрелки влево и вправо — другой день.`}
            onKeyDown={onKeyDown}
            onFocus={() => setActive((a) => a ?? n - 1)}
            onBlur={() => setActive(null)}
            onPointerLeave={() => setActive(null)}
            className={`relative flex items-end ${PLOT_HEIGHT} rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500`}
          >
            {[1, 0.5].map((f) => (
              <span key={f} aria-hidden="true" className="absolute inset-x-0 border-t border-gray-100" style={{ bottom: `${f * 100}%` }} />
            ))}
            <span aria-hidden="true" className="absolute inset-x-0 bottom-0 border-t border-gray-200" />
            {changeAt >= 0 && <span aria-hidden="true" data-testid="change-line" className="absolute -top-2 bottom-0 border-l-[1.5px] border-dashed border-gray-500" style={{ left: center(changeAt) }} />}
            {days.map((d, i) => (
              <span key={d.date} onPointerEnter={() => setActive(i)} onPointerDown={() => setActive(i)} className="relative h-full flex-1 min-w-0 flex items-end justify-center px-px">
                <span
                  className="block w-full max-w-6 rounded-t transition-opacity"
                  style={{
                    height: `${(d[metric] / max) * 100}%`,
                    backgroundColor: PRODUCTS[row.key].color,
                    opacity: (d.date === today ? 0.45 : 1) * (active !== null && active !== i ? 0.6 : 1),
                  }}
                />
              </span>
            ))}
          </div>
          {shown && active !== null && (
            <div
              role="status"
              className="absolute z-20 bottom-full mb-1 rounded-lg bg-gray-900 text-white text-xs px-2.5 py-2 shadow-lg pointer-events-none whitespace-nowrap"
              style={active < n / 2 ? { left: center(active) } : { right: `calc(100% - ${center(active)})` }}
            >
              <div className="text-gray-300 mb-1">
                {dayLabel(shown.date)}
                {shown.date === today && ', день не закончился'}
                {shown.date === changeDate && ', день изменения'}
              </div>
              {DAY_METRICS.map((m) => (
                <div key={m.key} className="flex justify-between gap-4">
                  <span className="text-gray-300">{m.label}</span>
                  <span className="font-semibold tabular-nums">{m.format(shown[m.key])}</span>
                </div>
              ))}
            </div>
          )}
          <div aria-hidden="true" className="relative h-5 mt-1 text-[10px] text-gray-500">
            {days.map(
              (d, i) =>
                i % labelEvery === 0 && (
                  <span key={d.date} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: center(i) }}>
                    {dayLabel(d.date)}
                  </span>
                ),
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function DaysCard({ data }: { data: ThreeProducts }) {
  const [metric, setMetric] = useState<DayMetric>('clicks');
  const max = sharedMax(data.products, metric);
  const days = data.products[0]?.days ?? [];
  const has = (iso: string) => days.some((d) => d.date === iso);
  const legend = [
    has(data.compare.changeDate) ? `Пунктир — день изменения, ${dayLabel(data.compare.changeDate)}.` : '',
    has(data.today) ? 'Бледный столбик — сегодня, день ещё не закончился.' : '',
    metric === 'spend' && hasFreeClicks(data.products, data.today) ? 'Переходы были, а расхода в этот день нет — оплата за заявку: деньги списываются не каждый день.' : '',
  ].filter(Boolean);
  return (
    <Card title="По дням" subtitle="Шкала у трёх графиков одна, их можно сравнивать между собой">
      <div className="flex flex-wrap gap-1.5 mb-5" role="group" aria-label="Показатель графика">
        {DAY_METRICS.map((m) => (
          <button
            key={m.key}
            type="button"
            aria-pressed={metric === m.key}
            onClick={() => setMetric(m.key)}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
              metric === m.key ? 'bg-indigo-600 text-white' : 'bg-white border border-gray-200 text-gray-600 hover:border-indigo-300'
            }`}
          >
            {m.label}
          </button>
        ))}
      </div>
      <div className="grid lg:grid-cols-3 gap-x-6 gap-y-8">
        {data.products.map((p) => (
          <DayBars key={p.key} row={p} metric={metric} max={max} changeDate={data.compare.changeDate} today={data.today} />
        ))}
      </div>
      {legend.length > 0 && <p className="text-xs text-gray-500 mt-3">{legend.join(' ')}</p>}
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-indigo-700 text-xs font-medium w-fit rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500">Показать таблицей</summary>
        <div className="mt-3">
          <TableWrap>
            <thead className="border-b border-gray-100">
              <tr>
                <Th>День</Th>
                {data.products.map((p) => (
                  <Th key={p.key} right>
                    {PRODUCTS[p.key].label}
                  </Th>
                ))}
              </tr>
            </thead>
            <tbody>
              {days.map((d, i) => (
                <tr key={d.date} className="border-b border-gray-50">
                  <Td>{dayLabel(d.date)}</Td>
                  {data.products.map((p) => {
                    const x = p.days[i];
                    return (
                      <Td key={p.key} right dim={!x.clicks && !x.leads && !x.spend}>
                        {formatCount(x.clicks)} / {formatCount(x.leads)} / {formatMoney(x.spend)}
                      </Td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </TableWrap>
          <p className="text-xs text-gray-500 mt-2">В каждой клетке: переходы / заявки / расход с НДС.</p>
        </div>
      </details>
    </Card>
  );
}

/** «14 → 23» и на сколько процентов. goodUp — куда хорошо меняться; без него процента нет. */
function Change({ before, after, format, goodUp }: { before: number | null; after: number | null; format: (v: number) => string; goodUp?: boolean }) {
  const p = goodUp === undefined ? null : changePercent(before, after);
  const good = p !== null && p !== 0 && p > 0 === goodUp;
  return (
    <>
      <span className="text-gray-500">{before === null ? '—' : format(before)}</span>
      <span className="text-gray-400" aria-label="стало">
        {' → '}
      </span>
      <span className="font-semibold text-gray-900">{after === null ? '—' : format(after)}</span>
      {p !== null && (
        <span className={`ml-1.5 text-xs ${p === 0 ? 'text-gray-500' : good ? 'text-emerald-700' : 'text-rose-700'}`}>
          {p > 0 ? '+' : ''}
          {p} %
        </span>
      )}
    </>
  );
}

function CompareCard({ data, onSinceChange }: { data: ThreeProducts; onSinceChange: (since: string) => void }) {
  const c = data.compare;
  // Неполный сегодняшний день нельзя мерить процентами против целых дней.
  const whole = !c.afterIsToday;
  const notes: { code: string; text: string }[] = [];
  if (!c.after) notes.push({ code: 'no-after', text: 'После изменения ещё не прошло ни одного дня: сравнение появится завтра.' });
  else if (c.afterIsToday) notes.push({ code: 'today', text: 'Полного дня после изменения ещё нет: справа сегодняшний, он не закончился, цифры вырастут.' });
  if (c.after && fewLeads(data.products)) notes.push({ code: 'few', text: 'Заявок после изменения пока мало, их разница может быть случайной. Сначала смотрите на переходы.' });
  return (
    <Card title="Неделя до и после изменений" subtitle={c.changeName ? `${dayLabel(c.changeDate)}: ${c.changeName}` : 'В среднем за день, сам день изменения не считается'}>
      <div className="flex flex-wrap items-end gap-x-5 gap-y-2 mb-3 text-xs text-gray-500">
        <label className="flex flex-col gap-1">
          День изменения
          <input
            type="date"
            value={c.changeDate}
            max={data.today}
            onChange={(e) => {
              if (e.target.value && e.target.value <= data.today) onSinceChange(e.target.value);
            }}
            className="border border-gray-200 rounded-lg px-2 py-1.5 text-sm text-gray-800 min-h-[38px]"
          />
        </label>
        <p className="pb-2">
          Было: {formatPeriod(c.before.from, c.before.to)}
          <br />
          Стало: {c.after ? formatPeriod(c.after.from, c.after.to) : 'ещё нет данных'}
        </p>
      </div>
      {notes.length > 0 && (
        <div className="space-y-1.5 mb-3">
          {notes.map((w) => (
            <Notice key={w.code} warning={w} />
          ))}
        </div>
      )}
      <TableWrap>
        <thead className="border-b border-gray-100">
          <tr>
            <Th>Товар</Th>
            <Th right>Переходов в день</Th>
            <Th right>Цена перехода</Th>
            <Th right>Заявок в день</Th>
            <Th right>Реклама в день</Th>
          </tr>
        </thead>
        <tbody>
          {data.products.map((p) => (
            <tr key={p.key} className="border-b border-gray-50 last:border-0 whitespace-nowrap">
              <Td>
                <ProductName k={p.key} />
              </Td>
              <Td right>
                <Change before={p.before.clicksPerDay} after={p.after?.clicksPerDay ?? null} format={formatTenth} goodUp={whole ? true : undefined} />
              </Td>
              <Td right>
                <Change before={p.before.costPerClick} after={p.after?.costPerClick ?? null} format={formatMoney} goodUp={whole ? false : undefined} />
              </Td>
              <Td right>
                <Change before={p.before.leadsPerDay} after={p.after?.leadsPerDay ?? null} format={formatTenth} />
              </Td>
              <Td right>
                <Change before={p.before.spendPerDay} after={p.after?.spendPerDay ?? null} format={formatMoney} />
              </Td>
            </tr>
          ))}
        </tbody>
      </TableWrap>
    </Card>
  );
}

function TotalsRow({ t }: { t: ProductTotals }) {
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <Tile label="Реклама трёх товаров" value={formatMoney(t.spend)} note="с НДС, столько уходит со счёта" />
      <Tile label="Заявок с рекламы" value={formatCount(t.leads)} note={`оплачено ${formatCount(t.paidOrders)}, ждём ${formatCount(t.waitingOrders)}`} />
      <Tile label="После рекламы сейчас" value={formatMoney(t.resultNow)} note="прибыль оплаченных заказов минус реклама" />
      <Tile label="Если оплатят все" value={formatMoney(t.resultIfAllPaid)} note={`ещё придёт ${formatMoney(t.profitWaiting)}`} />
    </div>
  );
}

export function ThreeProductsTab({ data, onSinceChange, updating }: { data: ThreeProducts; onSinceChange: (since: string) => void; updating?: boolean }) {
  const synced = data.metrikaSyncedAt ? new Date(data.metrikaSyncedAt) : null;
  return (
    <div className={`space-y-4 transition-opacity ${updating ? 'opacity-60' : ''}`} aria-busy={updating || undefined}>
      <TotalsRow t={data.totals} />
      {data.spendLastDate && data.spendLastDate < data.period.to && data.spendLastDate < data.today && (
        <Notice warning={{ code: 'spend-lag', text: `Расход и переходы загружены только по ${formatPeriod(data.spendLastDate, data.spendLastDate)}: за последние дни реклама здесь занижена.` }} />
      )}
      <div className="grid lg:grid-cols-3 gap-4 items-start">
        {data.products.map((p) => (
          <ProductCard key={p.key} row={p} />
        ))}
      </div>
      <DaysCard data={data} />
      <CompareCard data={data} onSinceChange={onSinceChange} />
      <Card title="Как считается">
        <ul className="text-xs text-gray-600 space-y-1.5 list-disc pl-4">
          <li>Здесь только заявки с рекламы Яндекса: у них есть метка клика. Заявка относится к товару, который человек заказал.</li>
          <li>Заказ считается по дню заявки, даже если его оплатили позже. Поэтому за последние дни «сейчас» ниже, чем будет потом.</li>
          <li>Прибыль заказа — сумма минус материалы, подрядчик, партнёр, зарплата и доставка, как в отчёте о прибыли. Налоги, аренда и комиссия банка не входят.</li>
          <li>Доля партнёра с футболки здесь считается по формуле CRM: 30 % от того, что осталось после заготовки и принта.</li>
          <li>Деньги, взятые сверх суммы заказа и не внесённые в CRM, здесь не видны.</li>
          <li>Холст и футболка со статусом «Отправлен» ещё ждут оплаты: они только переданы в производство. У фото «Отправлен» значит оплачен.</li>
          {synced && <li>Данные Директа и Метрики обновлены {synced.toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' })}.</li>}
        </ul>
      </Card>
    </div>
  );
}
