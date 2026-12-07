import { api } from './client';

/**
 * «Карусель» цен Ozon: одна группа моделей в акции, остальные отдыхают на
 * высокой цене. План собирается сам каждое утро; в кабинет Ozon он уходит
 * только по кнопке «Применить» (или сам, если включено автоприменение).
 */

export type CarouselItemKind = 'PRICE_RULES' | 'EXIT' | 'UPDATE' | 'ENTER' | 'PROMO';

export interface CarouselSettings {
  enabled: boolean;
  autoApply: boolean;
  floorPrice: number;
  restPrice: number;
  targetNet: number;
  groupCount: number;
  minEntryBoost: number;
  variablePercent: number;
  fixedCost: number;
  excludedPrefixes: string;
  activeGroup: number;
  activeSince: string | null;
}

export interface CarouselItem {
  kind: CarouselItemKind;
  productId: number;
  offerId: string;
  modelKey: string;
  groupNo: number;
  actionId: number;
  actionTitle: string | null;
  price: number;
  oldPrice: number | null;
  minPrice: number | null;
  boost: number | null;
  net: number | null;
  reason: string;
}

export interface CarouselGroupStat {
  groupNo: number;
  models: number;
  skus: number;
  eligible: number;
  eligibleShare: number;
  medianPrice: number | null;
  inAction: number;
  orders30d: number;
}

export interface CarouselSummary {
  switched: boolean;
  groupReason: string;
  targetPrice: number;
  groups: CarouselGroupStat[];
  counts: Record<CarouselItemKind, number>;
  avgActionPrice: number | null;
  avgNet: number | null;
  skus: number;
  excluded: number;
  elasticActionId: number;
}

export interface CarouselApplyResult {
  accepted: number;
  rejected: { offerId: string; kind: string; reason: string }[];
  errors: string[];
}

export interface CarouselPlan {
  id: string;
  createdAt: string;
  day: string;
  status: 'PROPOSED' | 'APPLYING' | 'APPLIED' | 'PARTIAL' | 'FAILED' | 'SUPERSEDED';
  activeGroup: number;
  summary: CarouselSummary;
  items: CarouselItem[];
  appliedAt: string | null;
  result: CarouselApplyResult | null;
}

export interface CarouselOverview {
  settings: CarouselSettings;
  plan: CarouselPlan | null;
  history: { day: string; status: string; activeGroup: number }[];
}

const base = (accountId: string) => `/marketplace/ozon/${accountId}/carousel`;

export const ozonCarouselApi = {
  overview: async (accountId: string): Promise<CarouselOverview> => {
    const { data } = await api.get<CarouselOverview>(base(accountId));
    return data;
  },

  updateSettings: async (
    accountId: string,
    dto: Partial<Omit<CarouselSettings, 'activeSince'>>,
  ): Promise<CarouselSettings> => {
    const { data } = await api.patch<CarouselSettings>(
      `${base(accountId)}/settings`,
      dto,
    );
    return data;
  },

  buildPlan: async (accountId: string): Promise<CarouselPlan> => {
    // Ozon отдаёт пороги по каждому товару постранично — это не быстро.
    const { data } = await api.post<CarouselPlan>(`${base(accountId)}/plan`, {}, {
      timeout: 180_000,
    });
    return data;
  },

  apply: async (accountId: string, planId: string): Promise<CarouselPlan> => {
    const { data } = await api.post<CarouselPlan>(
      `${base(accountId)}/plans/${planId}/apply`,
      {},
      { timeout: 180_000 },
    );
    return data;
  },
};
