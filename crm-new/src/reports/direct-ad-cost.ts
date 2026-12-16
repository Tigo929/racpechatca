/**
 * Расход Яндекс Директа в P&L (04.12.2026, по решению владельца).
 *
 * Раньше прибыль уменьшалась только на рекламу, внесённую руками расходным
 * ордером «Реклама». Директ туда никто не вносил, и с октября прибыль в
 * отчёте была завышена на всю рекламу. Теперь P&L сам берёт дневной расход
 * Директа из таблицы AdSpend — той же, что у экрана «Аналитика → Реклама»
 * (её раз в сутки заполняет синхронизация с API Метрики).
 *
 * Как считается:
 * - Метрика отдаёт расход без НДС (vatBasis EXCLUDED), а со счёта уходит с
 *   НДС — в отчёт идёт ×1,22. Ручные выгрузки кабинета уже с НДС.
 * - Бонус от Яндекса — не ваши деньги. Он покрывает расход по порядку,
 *   с даты начисления: первые 30 000 ₽ рекламы оплачены бонусом.
 * - Расход Директа руками в «Реклама» больше вносить не надо, иначе он
 *   вычтется дважды. Ручная «Реклама» остаётся для Авито и прочего.
 */

export const DIRECT_AD_SOURCE = 'YANDEX_DIRECT';
/**
 * НДС в счёте Директа — 22 % (ставка с 01.01.2026). Сверено 16.12.2026 с
 * отчётами Директа «с НДС» и «без НДС»: сентябрь–декабрь 2026 — ровно 1,22.
 * До 16.12.2026 здесь стояло 20 %, и реклама выглядела дешевле, чем есть.
 * Расхода за 2025 год в базе нет, поэтому ставка одна на все дни.
 */
export const DIRECT_VAT_RATE = 0.22;

/** Категория расхода в P&L — виртуальная, в таблице ExpenseOrder её нет. */
export const DIRECT_ADS_CATEGORY = 'DIRECT_ADS';
/** Та же реклама, но покрытая бонусом: в прибыль не идёт, видна справочно. */
export const DIRECT_ADS_BONUS_CATEGORY = 'DIRECT_ADS_BONUS';

export interface DirectAdBonus {
  /** С какого дня (ГГГГ-ММ-ДД, по Москве) бонус лежит на счёте. */
  from: string;
  /** Сколько начислено, ₽ (на счёте, с НДС — как и расход). */
  amount: number;
  note: string;
}

/**
 * Бонусы Яндекса на счёт Директа. Дату начисления владелец не назвал —
 * бонус покрывает расход с начала рекламы (кампания создана 28.08.2026).
 */
export const DIRECT_AD_BONUSES: DirectAdBonus[] = [
  {
    from: '2026-08-01',
    amount: 30000,
    note: 'бонус Яндекса со слов владельца, 04.12.2026',
  },
];

export interface AdSpendDayRow {
  /** День расхода: полночь UTC московского календарного дня. */
  date: Date;
  campaignId: string;
  spend: number;
  vatBasis: string;
}

export interface DirectAdDay {
  /** «2026-11-30» — московский день. */
  day: string;
  /** Расход дня с НДС, ₽. */
  gross: number;
  /** Сколько из него покрыл бонус, ₽. */
  bonus: number;
  /** Ваши деньги: gross − bonus, ₽. */
  cost: number;
}

export function spendWithVat(spend: number, vatBasis: string): number {
  return vatBasis === 'EXCLUDED' ? spend * (1 + DIRECT_VAT_RATE) : spend;
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const kop = (rub: number) => Math.round(rub * 100);

/**
 * Дневной расход Директа с НДС и долей бонуса. Строки — все дни с начала
 * самого раннего бонуса: бонус тратится по порядку, и чтобы понять, сколько
 * его осталось к 1 декабря, нужен весь расход до этого.
 *
 * Строка с пустым campaignId — итог дня из ручной выгрузки. Если за день
 * есть строки по кампаниям, итог дня не берём: иначе день посчитается дважды.
 */
export function directAdDays(
  rows: AdSpendDayRow[],
  bonuses: DirectAdBonus[] = DIRECT_AD_BONUSES,
): DirectAdDay[] {
  const byDay = new Map<string, { campaigns: number; total: number | null }>();
  for (const r of rows) {
    const day = isoDay(r.date);
    const acc = byDay.get(day) ?? { campaigns: 0, total: null };
    const gross = kop(spendWithVat(r.spend, r.vatBasis));
    if (r.campaignId) acc.campaigns += gross;
    else acc.total = (acc.total ?? 0) + gross;
    byDay.set(day, acc);
  }

  const pending = [...bonuses].sort((a, b) => a.from.localeCompare(b.from));
  let pool = 0;
  // Нарастающие итоги в копейках: рубли дня — разница округлённых итогов.
  // Так сумма по дням равна округлённой сумме (бонус ровно 30 000, а не
  // 29 999 из-за копеек каждого дня), а cost = gross − bonus в каждом дне.
  let grossKop = 0;
  let bonusKop = 0;
  const out: DirectAdDay[] = [];
  for (const day of [...byDay.keys()].sort()) {
    while (pending.length && pending[0].from <= day) {
      pool += kop(pending.shift()!.amount);
    }
    const acc = byDay.get(day)!;
    const gross = acc.campaigns > 0 ? acc.campaigns : (acc.total ?? 0);
    const covered = Math.min(pool, gross);
    pool -= covered;
    const grossRub =
      Math.round((grossKop + gross) / 100) - Math.round(grossKop / 100);
    const bonusRub =
      Math.round((bonusKop + covered) / 100) - Math.round(bonusKop / 100);
    grossKop += gross;
    bonusKop += covered;
    out.push({
      day,
      gross: grossRub,
      bonus: bonusRub,
      cost: grossRub - bonusRub,
    });
  }
  return out;
}

/** С какого дня нужен расход, чтобы правильно разложить бонус. */
export function directAdHistoryStart(
  bonuses: DirectAdBonus[] = DIRECT_AD_BONUSES,
): Date | null {
  const first = [...bonuses].sort((a, b) => a.from.localeCompare(b.from))[0];
  return first ? new Date(`${first.from}T00:00:00.000Z`) : null;
}

/**
 * Момент, которым день расхода встаёт в отчёт: середина московского дня.
 * Отчёты режут периоды по полуночи и в UTC, и по Москве — полдень попадает
 * в правильный день при любой из них.
 */
export function directAdMoment(day: string): Date {
  return new Date(`${day}T12:00:00.000Z`);
}
