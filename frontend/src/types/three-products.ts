/** Экран «Три товара» — тот же контракт, что ProductPerformanceResponse на бэкенде. */
export type ProductKey = 'PHOTO' | 'CANVAS' | 'TSHIRT';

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
  waitingOrders: number;
  /** Прибыль оплаченных заказов до вычета рекламы. */
  profitPaid: number;
  /** Прибыль, которую принесут неоплаченные, если оплатят все. */
  profitWaiting: number;
  resultNow: number;
  resultIfAllPaid: number;
  /** Заказы без себестоимости: в прибыль не вошли. */
  withoutCogs: number;
}

export interface ProductDay {
  date: string;
  clicks: number;
  leads: number;
  spend: number;
}

/** Средние за день в окне сравнения. */
export interface ProductPace {
  clicksPerDay: number;
  leadsPerDay: number;
  spendPerDay: number;
  costPerClick: number | null;
  leads: number;
}

export interface ProductRow {
  key: ProductKey;
  totals: ProductTotals;
  days: ProductDay[];
  before: ProductPace;
  after: ProductPace | null;
}

export interface ThreeProducts {
  period: { from: string; to: string };
  /** Сегодняшний московский день: он ещё не закончился. */
  today: string;
  compare: {
    changeDate: string;
    before: { from: string; to: string };
    after: { from: string; to: string } | null;
    afterIsToday: boolean;
    changeName: string | null;
  };
  spendLastDate: string | null;
  metrikaSyncedAt: string | null;
  totals: ProductTotals;
  products: ProductRow[];
}
