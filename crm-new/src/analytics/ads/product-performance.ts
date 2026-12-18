/**
 * Экран «Три товара»: фото, холсты и футболки рядом — от рубля рекламы до
 * прибыли, плюс сравнение «неделя до изменения — неделя после».
 *
 * Своих правил денег здесь нет: рекламная заявка и оплата — как на экране
 * «Реклама» (isAdLead, isPaid), прибыль заказа — методика P&L (orderMargin),
 * НДС — та же ставка. Новое только одно: расход кампаний раскладывается по
 * товарам. До 30.11.2026 все товары жили группами в одной кампании, поэтому
 * сначала смотрим на имя группы, потом на имя кампании.
 *
 * Заявка относится к товару, который человек заказал, а не к объявлению:
 * пришёл по рекламе фото и заказал холст — это заявка на холст.
 */
import {
  addDays,
  eachDay,
  type DateRange,
  type IsoDate,
} from '../../metrika/analytics/metrika-dates';
import { isPaid, VAT_RATE } from './ad-performance';

export const PRODUCT_KEYS = ['PHOTO', 'CANVAS', 'TSHIRT'] as const;
export type ProductKey = (typeof PRODUCT_KEYS)[number];

/** Неделя до и неделя после: в каждой есть все дни недели. */
export const COMPARE_DAYS = 7;

export function productOfSpend(
  campaignName: string,
  adGroupName: string,
): ProductKey {
  for (const name of [adGroupName, campaignName]) {
    if (/футбол/i.test(name)) return 'TSHIRT';
    if (/холст/i.test(name)) return 'CANVAS';
  }
  return 'PHOTO';
}

export interface ProductSpendInput {
  date: IsoDate;
  campaignName: string;
  adGroupName: string;
  /** Без НДС. */
  spend: number;
  clicks: number;
}

/** Только рекламные заявки — отбирает сервис. */
export interface ProductLeadInput {
  /** Московский день заявки. */
  date: IsoDate;
  status: string;
  productCategory: string;
  clientPaidAt: Date | null;
  /** Прибыль заказа по методике P&L; null — себестоимость неизвестна. */
  margin: number | null;
}

export interface ProductDay {
  date: IsoDate;
  clicks: number;
  leads: number;
  /** С НДС, ₽. */
  spend: number;
}

export interface ProductTotals {
  /** С НДС, ₽. */
  spend: number;
  clicks: number;
  costPerClick: number | null;
  leads: number;
  /** Заявки, которые потом удалили из CRM: в leads не входят. */
  deletedLeads: number;
  costPerLead: number | null;
  paidOrders: number;
  /** Ни оплачены, ни отменены — деньги ещё могут прийти. */
  waitingOrders: number;
  /** Прибыль оплаченных заказов до вычета рекламы. */
  profitPaid: number;
  /** Прибыль, которую принесут неоплаченные, если оплатят все. */
  profitWaiting: number;
  /** Оплаченное минус реклама. */
  resultNow: number;
  /** Оплаченное и ожидаемое минус реклама. */
  resultIfAllPaid: number;
  /** Заказы без себестоимости: в прибыль не вошли. */
  withoutCogs: number;
}

/** Темп за окно сравнения: средние за день, чтобы окна разной длины были сравнимы. */
export interface ProductPace {
  clicksPerDay: number;
  leadsPerDay: number;
  spendPerDay: number;
  costPerClick: number | null;
  leads: number;
}

export interface CompareWindows {
  changeDate: IsoDate;
  before: DateRange;
  /** null — после изменения ещё не было ни одного дня. */
  after: DateRange | null;
  /** Полных дней нет: показан сегодняшний, он ещё не закончился. */
  afterIsToday: boolean;
}

export interface ProductRow {
  key: ProductKey;
  totals: ProductTotals;
  days: ProductDay[];
  before: ProductPace;
  after: ProductPace | null;
}

export interface ProductPerformance {
  totals: ProductTotals;
  products: ProductRow[];
}

/**
 * День изменения не входит ни в одно окно: он смешанный — утро по-старому,
 * вечер по-новому. Сегодня берём, только если полных дней после ещё нет.
 */
export function compareWindows(
  changeDate: IsoDate,
  today: IsoDate,
): CompareWindows {
  const before = {
    from: addDays(changeDate, -COMPARE_DAYS),
    to: addDays(changeDate, -1),
  };
  const from = addDays(changeDate, 1);
  const weekEnd = addDays(changeDate, COMPARE_DAYS);
  const yesterday = addDays(today, -1);
  const to = weekEnd < yesterday ? weekEnd : yesterday;
  if (from <= to) {
    return { changeDate, before, after: { from, to }, afterIsToday: false };
  }
  const isToday = from === today;
  return {
    changeDate,
    before,
    after: isToday ? { from: today, to: today } : null,
    afterIsToday: isToday,
  };
}

const withVat = (net: number) => Math.round(net * (1 + VAT_RATE));
const per = (sum: number, n: number) => (n ? Math.round(sum / n) : null);
const tenth = (n: number) => Math.round(n * 10) / 10;

interface DayAcc {
  clicks: number;
  leads: number;
  spendNet: number;
}

function dayIndex(
  key: ProductKey,
  spend: ProductSpendInput[],
  leads: ProductLeadInput[],
): Map<IsoDate, DayAcc> {
  const byDay = new Map<IsoDate, DayAcc>();
  const at = (d: IsoDate) => {
    let a = byDay.get(d);
    if (!a) byDay.set(d, (a = { clicks: 0, leads: 0, spendNet: 0 }));
    return a;
  };
  for (const r of spend) {
    if (productOfSpend(r.campaignName, r.adGroupName) !== key) continue;
    const a = at(r.date);
    a.clicks += r.clicks;
    a.spendNet += r.spend;
  }
  for (const l of leads) {
    if (l.productCategory === key) at(l.date).leads += 1;
  }
  return byDay;
}

function pace(byDay: Map<IsoDate, DayAcc>, range: DateRange): ProductPace {
  const days = eachDay(range.from, range.to);
  let clicks = 0;
  let leads = 0;
  let net = 0;
  for (const d of days) {
    const a = byDay.get(d);
    if (!a) continue;
    clicks += a.clicks;
    leads += a.leads;
    net += a.spendNet;
  }
  return {
    clicksPerDay: tenth(clicks / days.length),
    leadsPerDay: tenth(leads / days.length),
    spendPerDay: Math.round(withVat(net) / days.length),
    // Расход 0 при переходах — оплата за заявку или расход ещё не пришёл, а не «бесплатный клик».
    costPerClick: net ? per(withVat(net), clicks) : null,
    leads,
  };
}

function totalsOf(
  spendNet: number,
  clicks: number,
  leads: ProductLeadInput[],
  deletedLeads: number,
): ProductTotals {
  let paidOrders = 0;
  let waitingOrders = 0;
  let profitPaid = 0;
  let profitWaiting = 0;
  let withoutCogs = 0;
  for (const l of leads) {
    if (l.status === 'CANCELLED') continue;
    const paid = isPaid(l);
    if (paid) paidOrders += 1;
    else waitingOrders += 1;
    if (l.margin === null) withoutCogs += 1;
    else if (paid) profitPaid += l.margin;
    else profitWaiting += l.margin;
  }
  const spend = withVat(spendNet);
  const paidRub = Math.round(profitPaid);
  const waitingRub = Math.round(profitWaiting);
  return {
    spend,
    clicks,
    costPerClick: spend ? per(spend, clicks) : null,
    leads: leads.length,
    deletedLeads,
    costPerLead: spend ? per(spend, leads.length) : null,
    paidOrders,
    waitingOrders,
    profitPaid: paidRub,
    profitWaiting: waitingRub,
    resultNow: paidRub - spend,
    resultIfAllPaid: paidRub + waitingRub - spend,
    withoutCogs,
  };
}

export function computeProductPerformance(input: {
  period: DateRange;
  compare: CompareWindows;
  spend: ProductSpendInput[];
  leads: ProductLeadInput[];
  /** Удалённые рекламные заявки: день и товар. */
  deleted: { date: IsoDate; productCategory: string }[];
}): ProductPerformance {
  const { period, compare } = input;
  const inPeriod = (r: { date: IsoDate }) =>
    r.date >= period.from && r.date <= period.to;
  const days = eachDay(period.from, period.to);
  const leadsIn = input.leads.filter(inPeriod);
  const deletedIn = input.deleted.filter(inPeriod);
  let spendAll = 0;
  let clicksAll = 0;

  const products = PRODUCT_KEYS.map((key): ProductRow => {
    const byDay = dayIndex(key, input.spend, input.leads);
    let net = 0;
    let clicks = 0;
    const rows = days.map((date): ProductDay => {
      const a = byDay.get(date);
      net += a?.spendNet ?? 0;
      clicks += a?.clicks ?? 0;
      return {
        date,
        clicks: a?.clicks ?? 0,
        leads: a?.leads ?? 0,
        spend: withVat(a?.spendNet ?? 0),
      };
    });
    spendAll += net;
    clicksAll += clicks;
    return {
      key,
      totals: totalsOf(
        net,
        clicks,
        leadsIn.filter((l) => l.productCategory === key),
        deletedIn.filter((l) => l.productCategory === key).length,
      ),
      days: rows,
      before: pace(byDay, compare.before),
      after: compare.after ? pace(byDay, compare.after) : null,
    };
  });

  return {
    totals: totalsOf(spendAll, clicksAll, leadsIn, deletedIn.length),
    products,
  };
}
