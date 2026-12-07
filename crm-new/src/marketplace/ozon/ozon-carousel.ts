/**
 * «Карусель» цен Ozon — правила без сети и базы.
 *
 * Зачем. Ozon даёт бустинг в «Эластичном бустинге» за скидку от медианной
 * цены за 30 дней, а если товар долго стоял в акции — от прежней акционной
 * цены. Поэтому чем дольше товар в акции, тем ниже Ozon требует цену, пока
 * она не уходит в минус. Владелец (07.12.2026) предложил делить товары на
 * группы: одна группа в акции, остальные отдыхают на высокой цене и
 * «восстанавливают» медиану, потом группы меняются местами.
 *
 * Дни здесь не угадываются. Ozon сам говорит по каждому товару, при какой
 * цене даст минимальный (15%) и максимальный (55%) бустинг. Группа в акции
 * держится, пока эти пороги не опустились ниже минимальной цены, а уступает
 * место, когда другая группа отдохнула и даёт цену лучше.
 *
 * Чего здесь нет: запросов в Ozon и записи в базу — это сервис. Здесь только
 * решение, его можно проверить тестом строка за строкой.
 */

/** Правила кабинета — из OzonCarouselSettings. */
export interface CarouselRules {
  /** Ниже этой цены продавца товар не встаёт ни в одну акцию. */
  floorPrice: number;
  /** Цена отдыха — цена товара вне акции. */
  restPrice: number;
  /** Сколько хотим чистыми с продажи, ₽. */
  targetNet: number;
  groupCount: number;
  /** Минимальный бустинг, ради которого стоит входить в акцию, %. */
  minEntryBoost: number;
  /** Доля цены на комиссию, эквайринг, возвраты и налог: 0.64. */
  variableShare: number;
  /** Расходы на продажу, не зависящие от цены, ₽. */
  fixedCost: number;
  /** Начала артикулов, которые карусель не трогает (кастом). */
  excludedPrefixes: string[];
}

/** Что Ozon говорит о товаре в «Эластичном бустинге». */
export interface ElasticState {
  /** Товар уже в акции. */
  inAction: boolean;
  /** Цена в акции, если товар в ней. */
  actionPrice: number;
  /** При цене не выше этой — минимальный бустинг (15%). */
  priceMinBoost: number;
  /** При цене не выше этой — максимальный бустинг (55%). */
  priceMaxBoost: number;
  minBoost: number;
  maxBoost: number;
  currentBoost: number;
  /** Цена, которую видит покупатель с картой Ozon. */
  buyerPrice: number | null;
}

/** Другая акция Ozon («Новогодний бустинг», «12.12»), где товар — кандидат. */
export interface PromoOffer {
  actionId: number;
  title: string;
  /** Самая высокая цена, при которой Ozon пустит товар в акцию. */
  maxActionPrice: number;
  participating: boolean;
}

export interface CarouselSku {
  productId: number;
  offerId: string;
  modelKey: string;
  price: number;
  oldPrice: number;
  minPrice: number;
  /** Ozon сам добавляет товар в свои акции. Карусели это мешает. */
  autoAddEnabled: boolean;
  orders30d: number;
  elastic: ElasticState | null;
  promos: PromoOffer[];
}

export type CarouselItemKind =
  /** Минимальная цена = пол, цена = цена отдыха, автодобавление выкл. */
  | 'PRICE_RULES'
  /** Снять с эластичного бустинга. */
  | 'EXIT'
  /** Поменять цену в бустинге вслед за порогами Ozon. */
  | 'UPDATE'
  /** Поставить в эластичный бустинг. */
  | 'ENTER'
  /** Поставить в другую акцию Ozon. */
  | 'PROMO';

export interface CarouselItem {
  kind: CarouselItemKind;
  productId: number;
  offerId: string;
  modelKey: string;
  groupNo: number;
  /** Акция Ozon; для PRICE_RULES — 0. */
  actionId: number;
  actionTitle: string | null;
  /**
   * Цена, которая уйдёт в Ozon: цена акции для ENTER/UPDATE/PROMO, цена
   * отдыха для EXIT (так Ozon снимает товар с бустинга), цена товара для
   * PRICE_RULES.
   */
  price: number;
  oldPrice: number | null;
  minPrice: number | null;
  /** Ожидаемый бустинг, %. */
  boost: number | null;
  /** Сколько останется чистыми с продажи по этой цене, ₽. */
  net: number | null;
  reason: string;
}

export interface CarouselGroupStat {
  groupNo: number;
  models: number;
  skus: number;
  /** Товаров, которые можно поставить в бустинг не ниже пола. */
  eligible: number;
  eligibleShare: number;
  /** Медиана лучшей цены в бустинге среди подходящих, ₽. */
  medianPrice: number | null;
  inAction: number;
  orders30d: number;
}

export interface CarouselPlanResult {
  activeGroup: number;
  switched: boolean;
  /** Почему группа сменилась или осталась — человеческим языком. */
  groupReason: string;
  /** Цена, с которой остаётся targetNet. */
  targetPrice: number;
  groups: CarouselGroupStat[];
  items: CarouselItem[];
}

/** Ozon даёт эластичный бустинг этой акцией; id берётся из /v1/actions. */
export const ELASTIC_ACTION_TYPE = 'ELASTIC_BOOSTING';

/**
 * Доля подходящих товаров, при которой группа «готова» войти в акцию, и
 * ниже которой группа в акции уже «выдохлась».
 */
const READY_SHARE = 0.6;
const ALIVE_SHARE = 0.4;

export function isExcluded(offerId: string, prefixes: string[]): boolean {
  const o = offerId.toLowerCase();
  return prefixes.some((p) => p && o.startsWith(p.toLowerCase()));
}

const SIZE_RE = /-(xxs|xs|s|m|l|xl|xxl|xxxl|2xl|3xl|4xl|5xl|s1|m1|l1)$/i;
const COLOR_RE =
  /-(black|white|grey|gray|beige|blue|navy|red|green|pink|yellow|khaki|chern|bel)$/i;

/**
 * Модель по артикулу: без размера и цвета. «cat-3-4-black-S» → «cat-3-4».
 * Нужна, когда Ozon не отдал model_id.
 */
export function modelKeyFromOffer(offerId: string): string {
  return offerId.replace(SIZE_RE, '').replace(COLOR_RE, '');
}

/** Сколько остаётся чистыми с продажи по цене продавца. */
export function netAt(price: number, rules: CarouselRules): number {
  return Math.round(price * (1 - rules.variableShare) - rules.fixedCost);
}

/** Цена продавца, с которой остаётся net. */
export function priceForNet(net: number, rules: CarouselRules): number {
  return Math.ceil((rules.fixedCost + net) / (1 - rules.variableShare));
}

/**
 * Бустинг при цене. Ozon: «чем ниже цена, тем выше бустинг» — от минимума
 * на верхнем пороге до максимума на нижнем. Между порогами считаем по
 * прямой: точной формулы Ozon не публикует, а пороги приходят каждый день.
 */
export function boostAt(price: number, e: ElasticState): number {
  if (price > e.priceMinBoost) return 0;
  if (price <= e.priceMaxBoost) return e.maxBoost;
  const span = e.priceMinBoost - e.priceMaxBoost;
  if (span <= 0) return e.maxBoost;
  const share = (e.priceMinBoost - price) / span;
  return Math.round((e.minBoost + (e.maxBoost - e.minBoost) * share) * 10) / 10;
}

/**
 * Лучшая цена в бустинге не ниже пола: максимальный бустинг, если Ozon даёт
 * его не ниже пола, иначе сам пол. null — даже минимальный бустинг Ozon
 * даёт только ниже пола, то есть в минус или впритык.
 */
export function bestElasticPrice(
  e: ElasticState,
  floor: number,
): { price: number; boost: number } | null {
  if (e.priceMinBoost <= 0 || e.priceMinBoost < floor) return null;
  const price = Math.ceil(Math.max(floor, e.priceMaxBoost));
  return { price, boost: boostAt(price, e) };
}

/**
 * Группы моделей. Уже назначенные не трогаем — иначе модели скакали бы
 * между группами каждый день. Новые раскладываем так, чтобы продажи и
 * число моделей в группах были примерно равны: в каждой группе должно
 * быть что продавать, когда придёт её очередь.
 */
export function assignGroups(
  models: { key: string; orders: number }[],
  existing: Map<string, number>,
  groupCount: number,
): Map<string, number> {
  const result = new Map<string, number>();
  const load = Array.from({ length: groupCount }, () => ({
    orders: 0,
    count: 0,
  }));
  for (const m of models) {
    const g = existing.get(m.key);
    if (g && g >= 1 && g <= groupCount) {
      result.set(m.key, g);
      load[g - 1].orders += m.orders;
      load[g - 1].count += 1;
    }
  }
  const fresh = models
    .filter((m) => !result.has(m.key))
    .sort((a, b) => b.orders - a.orders || a.key.localeCompare(b.key));
  for (const m of fresh) {
    let best = 0;
    for (let i = 1; i < groupCount; i += 1) {
      const a = load[i];
      const b = load[best];
      // Продажи важнее числа моделей: группа без ходовых моделей в свою
      // очередь ничего не продаст.
      if (
        (m.orders > 0 && a.orders < b.orders) ||
        ((m.orders === 0 || a.orders === b.orders) && a.count < b.count)
      ) {
        best = i;
      }
    }
    result.set(m.key, best + 1);
    load[best].orders += m.orders;
    load[best].count += 1;
  }
  return result;
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

const rub = (n: number) => `${n.toLocaleString('ru-RU')} ₽`;

export interface CarouselPlanInput {
  rules: CarouselRules;
  skus: CarouselSku[];
  /** modelKey → номер группы (после assignGroups). */
  groups: Map<string, number>;
  /** Какая группа в акции сейчас. */
  activeGroup: number;
  /** id акции «Эластичный бустинг». */
  elasticActionId: number;
}

export function planCarousel(input: CarouselPlanInput): CarouselPlanResult {
  const { rules, groups } = input;
  const floor = rules.floorPrice;
  const targetPrice = priceForNet(rules.targetNet, rules);
  const managed = input.skus.filter(
    (s) => !isExcluded(s.offerId, rules.excludedPrefixes),
  );
  const groupOf = (s: CarouselSku) => groups.get(s.modelKey) ?? 1;

  const best = new Map<number, { price: number; boost: number } | null>();
  for (const s of managed) {
    best.set(
      s.productId,
      s.elastic ? bestElasticPrice(s.elastic, floor) : null,
    );
  }
  const isEligible = (s: CarouselSku) => {
    const b = best.get(s.productId);
    return Boolean(b && b.boost >= rules.minEntryBoost);
  };

  const stats: CarouselGroupStat[] = [];
  for (let g = 1; g <= rules.groupCount; g += 1) {
    const inGroup = managed.filter((s) => groupOf(s) === g);
    const eligible = inGroup.filter(isEligible);
    stats.push({
      groupNo: g,
      models: new Set(inGroup.map((s) => s.modelKey)).size,
      skus: inGroup.length,
      eligible: eligible.length,
      eligibleShare: inGroup.length ? eligible.length / inGroup.length : 0,
      medianPrice: median(eligible.map((s) => best.get(s.productId)!.price)),
      inAction: inGroup.filter((s) => s.elastic?.inAction).length,
      orders30d: inGroup.reduce((sum, s) => sum + s.orders30d, 0),
    });
  }
  const stat = (g: number) => stats[g - 1];
  const ready = (g: number) =>
    stat(g).eligibleShare >= READY_SHARE &&
    (stat(g).medianPrice ?? 0) >= targetPrice;
  const alive = (g: number) => stat(g).eligibleShare >= ALIVE_SHARE;

  // Какая группа в акции сегодня.
  let current =
    input.activeGroup >= 1 && input.activeGroup <= rules.groupCount
      ? input.activeGroup
      : 1;
  const order = Array.from(
    { length: rules.groupCount - 1 },
    (_, i) => ((current - 1 + i + 1) % rules.groupCount) + 1,
  );
  let switched = false;
  let groupReason: string;
  const cur = stat(current);
  if (alive(current) && (cur.medianPrice ?? 0) >= targetPrice) {
    groupReason = `Группа ${current} в акции: Ozon даёт бустинг ${cur.eligible} товарам из ${cur.skus}, медиана цены ${rub(cur.medianPrice ?? 0)}.`;
  } else {
    const rested = order.find(ready);
    const fallback = alive(current)
      ? undefined
      : order.find((g) => stat(g).eligibleShare >= READY_SHARE);
    const next = rested ?? fallback;
    if (next) {
      groupReason = alive(current)
        ? `Группа ${current} подешевела в акции (медиана ${rub(cur.medianPrice ?? 0)}, нужно ${rub(targetPrice)} для ${rub(rules.targetNet)} чистыми) — уходит отдыхать. Группа ${next} отдохнула: медиана ${rub(stat(next).medianPrice ?? 0)}.`
        : `Группа ${current} выдохлась: бустинг не ниже ${rub(floor)} осталось дать ${cur.eligible} товарам из ${cur.skus}. В акцию идёт группа ${next}.`;
      current = next;
      switched = true;
    } else if (alive(current)) {
      groupReason = `Группа ${current} остаётся в акции, хотя цена сползла до ${rub(cur.medianPrice ?? 0)}: другие группы ещё не отдохнули.`;
    } else if (cur.eligible > 0) {
      groupReason = `Ни одна группа пока не проходит целиком: большинству товаров Ozon даёт бустинг только ниже ${rub(floor)}. Они отдыхают по ${rub(rules.restPrice)}; в бустинг идут только ${cur.eligible} товаров группы ${current}, где он выходит не ниже минимальной цены.`;
    } else {
      groupReason = `Ни одна группа пока не проходит: Ozon даёт бустинг только ниже ${rub(floor)}. Все товары отдыхают по ${rub(rules.restPrice)}, ждём, пока пороги поднимутся.`;
    }
  }

  const items: CarouselItem[] = [];
  const touchedBelowMin = new Set<number>();
  for (const s of managed) {
    const g = groupOf(s);
    const b = best.get(s.productId) ?? null;
    const e = s.elastic;
    const base = {
      productId: s.productId,
      offerId: s.offerId,
      modelKey: s.modelKey,
      groupNo: g,
      oldPrice: null,
      minPrice: null,
    };

    if (e?.inAction) {
      if (g !== current) {
        items.push({
          ...base,
          kind: 'EXIT',
          actionId: input.elasticActionId,
          actionTitle: 'Эластичный бустинг',
          price: Math.max(s.price, rules.restPrice),
          boost: 0,
          net: null,
          reason: `Группа ${g} отдыхает.`,
        });
      } else if (!b) {
        items.push({
          ...base,
          kind: 'EXIT',
          actionId: input.elasticActionId,
          actionTitle: 'Эластичный бустинг',
          price: Math.max(s.price, rules.restPrice),
          boost: 0,
          net: null,
          reason: `Даже 15% бустинга Ozon даёт только при цене до ${rub(e.priceMinBoost)} — ниже минимальной ${rub(floor)}.`,
        });
      } else if (b.price !== e.actionPrice) {
        items.push({
          ...base,
          kind: 'UPDATE',
          actionId: input.elasticActionId,
          actionTitle: 'Эластичный бустинг',
          price: b.price,
          boost: b.boost,
          net: netAt(b.price, rules),
          reason: `Порог Ozon сдвинулся: было ${rub(e.actionPrice)}, теперь ${b.boost}% бустинга при ${rub(b.price)}.`,
        });
        if (b.price < s.minPrice) touchedBelowMin.add(s.productId);
      }
    } else if (g === current && b && b.boost >= rules.minEntryBoost) {
      items.push({
        ...base,
        kind: 'ENTER',
        actionId: input.elasticActionId,
        actionTitle: 'Эластичный бустинг',
        price: b.price,
        boost: b.boost,
        net: netAt(b.price, rules),
        reason: `Очередь группы ${g}: ${b.boost}% бустинга при ${rub(b.price)}.`,
      });
      if (b.price < s.minPrice) touchedBelowMin.add(s.productId);
    }

    for (const p of s.promos) {
      if (p.participating) continue;
      const price = Math.floor(p.maxActionPrice);
      if (price < floor) continue;
      if (price < targetPrice && g !== current) continue;
      items.push({
        ...base,
        kind: 'PROMO',
        actionId: p.actionId,
        actionTitle: p.title,
        price,
        boost: null,
        net: netAt(price, rules),
        reason:
          price >= targetPrice
            ? `Ozon пускает в «${p.title}» по ${rub(price)} — остаётся ${rub(netAt(price, rules))}.`
            : `Группа ${g} в акции, и «${p.title}» не ниже минимальной цены.`,
      });
      if (price < s.minPrice) touchedBelowMin.add(s.productId);
    }
  }

  // Порядок цен в кабинете: автодобавление Ozon выключено, чтобы акциями
  // управляла карусель, а не Ozon; товары с чужой ценой возвращаем к цене
  // отдыха. Минимальную цену опускаем до пола только тем, кто встаёт в акцию
  // ниже неё: у остальных она — страховка, и трогать её незачем. Выше цены
  // Ozon её не примет, ниже пола — не пускаем.
  const priceItems: CarouselItem[] = [];
  for (const s of managed) {
    const price = rules.restPrice;
    const minPrice =
      touchedBelowMin.has(s.productId) ||
      s.minPrice < floor ||
      s.minPrice > price
        ? floor
        : s.minPrice;
    const needsRules =
      minPrice !== s.minPrice || s.autoAddEnabled || s.price !== price;
    if (!needsRules) continue;
    // Зачёркнутую цену не придумываем: оставляем ту, что стоит, а если она
    // не выше новой цены (Ozon такую не примет) — убираем.
    const oldPrice = s.oldPrice > price ? s.oldPrice : 0;
    const why: string[] = [];
    if (minPrice !== s.minPrice) {
      why.push(`минимальная цена ${rub(s.minPrice)} → ${rub(minPrice)}`);
    }
    if (s.price !== price) why.push(`цена ${rub(s.price)} → ${rub(price)}`);
    if (s.autoAddEnabled) why.push('автодобавление Ozon в акции — выключить');
    priceItems.push({
      productId: s.productId,
      offerId: s.offerId,
      modelKey: s.modelKey,
      groupNo: groupOf(s),
      kind: 'PRICE_RULES',
      actionId: 0,
      actionTitle: null,
      price,
      oldPrice,
      minPrice,
      boost: null,
      net: netAt(price, rules),
      reason: why.join('; ') || 'минимальная цена под цену акции',
    });
  }

  return {
    activeGroup: current,
    switched,
    groupReason,
    targetPrice,
    groups: stats,
    items: [...priceItems, ...items].sort(
      (a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind],
    ),
  };
}

/** Сначала цены и снятие, потом постановка: так Ozon не отобьёт цену акции. */
const KIND_ORDER: Record<CarouselItemKind, number> = {
  PRICE_RULES: 0,
  EXIT: 1,
  UPDATE: 2,
  ENTER: 3,
  PROMO: 4,
};
