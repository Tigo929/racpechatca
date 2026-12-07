import {
  assignGroups,
  bestElasticPrice,
  boostAt,
  modelKeyFromOffer,
  netAt,
  planCarousel,
  priceForNet,
  type CarouselRules,
  type CarouselSku,
  type ElasticState,
} from './ozon-carousel';

const RULES: CarouselRules = {
  floorPrice: 2490,
  restPrice: 4290,
  targetNet: 400,
  groupCount: 3,
  minEntryBoost: 30,
  variableShare: 0.64,
  fixedCost: 623,
  excludedPrefixes: ['papa', 'папа', 'eyes', 'customer'],
};

const elastic = (over: Partial<ElasticState> = {}): ElasticState => ({
  inAction: false,
  actionPrice: 0,
  priceMinBoost: 3900,
  priceMaxBoost: 3390,
  minBoost: 15,
  maxBoost: 55,
  currentBoost: 0,
  buyerPrice: 2040,
  ...over,
});

let nextId = 1;
const sku = (
  offerId: string,
  over: Partial<CarouselSku> = {},
): CarouselSku => ({
  productId: nextId++,
  offerId,
  modelKey: modelKeyFromOffer(offerId),
  price: 4290,
  oldPrice: 5000,
  minPrice: 2490,
  autoAddEnabled: false,
  orders30d: 0,
  elastic: elastic(),
  promos: [],
  ...over,
});

const groupsOf = (pairs: [string, number][]) => new Map(pairs);

describe('Карусель цен Ozon', () => {
  describe('деньги с одной продажи', () => {
    it('совпадает с отчётом начислений: 3 390 ₽ → ~600 ₽ чистыми', () => {
      expect(netAt(3390, RULES)).toBe(597);
      expect(netAt(1731, RULES)).toBe(0);
    });

    it('400 ₽ чистыми — с цены 2 842 ₽', () => {
      expect(priceForNet(400, RULES)).toBe(2842);
      expect(netAt(2842, RULES)).toBeGreaterThanOrEqual(400);
    });
  });

  describe('бустинг при цене', () => {
    const e = elastic({ priceMinBoost: 3000, priceMaxBoost: 2000 });
    it('выше верхнего порога — бустинга нет, ниже нижнего — максимум', () => {
      expect(boostAt(3100, e)).toBe(0);
      expect(boostAt(2000, e)).toBe(55);
      expect(boostAt(1500, e)).toBe(55);
    });
    it('между порогами — по прямой', () => {
      expect(boostAt(2500, e)).toBe(35);
    });
  });

  describe('лучшая цена в бустинге не ниже пола', () => {
    it('сегодняшние пороги (2 139 / 1 611 ₽) — в акцию нельзя', () => {
      expect(
        bestElasticPrice(
          elastic({ priceMinBoost: 2139, priceMaxBoost: 1611 }),
          2490,
        ),
      ).toBeNull();
    });
    it('максимальный бустинг не ниже пола — берём его', () => {
      expect(
        bestElasticPrice(
          elastic({ priceMinBoost: 3900, priceMaxBoost: 3390 }),
          2490,
        ),
      ).toEqual({ price: 3390, boost: 55 });
    });
    it('максимум ниже пола — встаём ровно на пол с частичным бустингом', () => {
      expect(
        bestElasticPrice(
          elastic({ priceMinBoost: 3000, priceMaxBoost: 2000 }),
          2490,
        ),
      ).toEqual({ price: 2490, boost: 35.4 });
    });
  });

  it('модель — артикул без цвета и размера', () => {
    expect(modelKeyFromOffer('cat-3-4-black-S')).toBe('cat-3-4');
    expect(modelKeyFromOffer('pantera-5-XL')).toBe('pantera-5');
    expect(modelKeyFromOffer('mem-1-black-S1')).toBe('mem-1');
    expect(modelKeyFromOffer('labrov-prosto-XXL')).toBe('labrov-prosto');
  });

  describe('группы', () => {
    it('ходовые модели — по разным группам, остальные — поровну', () => {
      const g = assignGroups(
        [
          { key: 'a', orders: 5 },
          { key: 'b', orders: 3 },
          { key: 'c', orders: 2 },
          { key: 'd', orders: 0 },
          { key: 'e', orders: 0 },
          { key: 'f', orders: 0 },
        ],
        new Map(),
        3,
      );
      expect(new Set([g.get('a'), g.get('b'), g.get('c')]).size).toBe(3);
      expect(new Set([g.get('d'), g.get('e'), g.get('f')]).size).toBe(3);
    });

    it('назначенную группу не меняет', () => {
      const g = assignGroups(
        [
          { key: 'a', orders: 9 },
          { key: 'b', orders: 0 },
        ],
        new Map([['a', 3]]),
        3,
      );
      expect(g.get('a')).toBe(3);
    });
  });

  describe('план на день', () => {
    it('когда Ozon даёт бустинг только ниже пола — никто не входит, все отдыхают', () => {
      const low = elastic({ priceMinBoost: 2139, priceMaxBoost: 1611 });
      const plan = planCarousel({
        rules: RULES,
        skus: [
          sku('cat-1-black-M', { elastic: low }),
          sku('ai-car-1-black-M', { elastic: low }),
        ],
        groups: groupsOf([
          ['cat-1', 1],
          ['ai-car-1', 2],
        ]),
        activeGroup: 1,
        elasticActionId: 1977747,
      });
      expect(plan.items.filter((i) => i.kind === 'ENTER')).toHaveLength(0);
      expect(plan.switched).toBe(false);
      expect(plan.groupReason).toContain('Ни одна группа пока не проходит');
    });

    it('минимальную цену у отдыхающих не трогаем, автодобавление Ozon — выключить, кастом не трогаем', () => {
      const plan = planCarousel({
        rules: RULES,
        skus: [
          sku('cat-1-black-M', { minPrice: 3390, autoAddEnabled: true }),
          sku('papa-black-XL', { minPrice: 3390, autoAddEnabled: true }),
          sku('ПАПА-black-XL', { minPrice: 3390, autoAddEnabled: true }),
        ],
        groups: groupsOf([['cat-1', 1]]),
        activeGroup: 1,
        elasticActionId: 1977747,
      });
      const rules = plan.items.filter((i) => i.kind === 'PRICE_RULES');
      expect(rules.map((i) => i.offerId)).toEqual(['cat-1-black-M']);
      expect(rules[0].minPrice).toBe(3390);
      expect(rules[0].reason).not.toContain('минимальная цена');
      expect(rules[0].price).toBe(4290);
      expect(plan.items.some((i) => i.offerId.startsWith('papa'))).toBe(false);
      expect(plan.items.some((i) => i.offerId.startsWith('ПАПА'))).toBe(false);
    });

    it('входит в бустинг ниже своей минимальной цены — минимальная опускается до пола', () => {
      const plan = planCarousel({
        rules: RULES,
        skus: [
          sku('cat-1-black-M', {
            minPrice: 3390,
            elastic: elastic({ priceMinBoost: 3000, priceMaxBoost: 2000 }),
          }),
        ],
        groups: groupsOf([['cat-1', 1]]),
        activeGroup: 1,
        elasticActionId: 1977747,
      });
      const enter = plan.items.find((i) => i.kind === 'ENTER')!;
      expect(enter.price).toBe(2490);
      const rules = plan.items.find((i) => i.kind === 'PRICE_RULES')!;
      expect(rules.minPrice).toBe(2490);
    });

    it('минимальная цена ниже пола поднимается до пола', () => {
      const plan = planCarousel({
        rules: RULES,
        skus: [sku('cat-1-black-M', { minPrice: 0 })],
        groups: groupsOf([['cat-1', 1]]),
        activeGroup: 1,
        elasticActionId: 1977747,
      });
      const rules = plan.items.find((i) => i.kind === 'PRICE_RULES')!;
      expect(rules.minPrice).toBe(2490);
    });

    it('товар с чужой ценой возвращается к цене отдыха', () => {
      const plan = planCarousel({
        rules: RULES,
        skus: [sku('mem-1-black-S1', { price: 2151, oldPrice: 6000 })],
        groups: groupsOf([['mem-1', 2]]),
        activeGroup: 1,
        elasticActionId: 1977747,
      });
      const item = plan.items.find((i) => i.kind === 'PRICE_RULES')!;
      expect(item.price).toBe(4290);
      expect(item.oldPrice).toBe(6000);
    });

    it('зачёркнутую цену не придумываем', () => {
      const plan = planCarousel({
        rules: RULES,
        skus: [sku('mem-1-black-S1', { price: 2151, oldPrice: 3000 })],
        groups: groupsOf([['mem-1', 2]]),
        activeGroup: 1,
        elasticActionId: 1977747,
      });
      const item = plan.items.find((i) => i.kind === 'PRICE_RULES')!;
      expect(item.oldPrice).toBe(0);
    });

    it('новогодняя акция по 4 076 ₽ — даже группе на отдыхе; ниже нужной цены — только группе в акции', () => {
      const low = elastic({ priceMinBoost: 2139, priceMaxBoost: 1611 });
      const plan = planCarousel({
        rules: RULES,
        skus: [
          sku('nitki-4-black-XXL', {
            elastic: low,
            promos: [
              {
                actionId: 4550621,
                title: 'Новогодний максимальный бустинг',
                maxActionPrice: 4076,
                participating: false,
              },
            ],
          }),
          sku('nitki-4-black-XL', {
            elastic: low,
            promos: [
              {
                actionId: 4550621,
                title: 'Новогодний максимальный бустинг',
                maxActionPrice: 1738,
                participating: false,
              },
            ],
          }),
          sku('cat-1-black-M', {
            elastic: low,
            promos: [
              {
                actionId: 4572523,
                title: 'Новогодний супербустинг',
                maxActionPrice: 2600,
                participating: false,
              },
            ],
          }),
        ],
        groups: groupsOf([
          ['nitki-4', 2],
          ['cat-1', 3],
        ]),
        activeGroup: 1,
        elasticActionId: 1977747,
      });
      const promos = plan.items.filter((i) => i.kind === 'PROMO');
      expect(promos.map((i) => [i.offerId, i.price])).toEqual([
        ['nitki-4-black-XXL', 4076],
      ]);
      expect(promos[0].net).toBe(netAt(4076, RULES));
    });

    it('группа выдохлась — снимаем её и ставим отдохнувшую', () => {
      const tired = elastic({
        inAction: true,
        actionPrice: 2490,
        priceMinBoost: 2139,
        priceMaxBoost: 1611,
      });
      const rested = elastic({ priceMinBoost: 3900, priceMaxBoost: 3390 });
      const plan = planCarousel({
        rules: RULES,
        skus: [
          sku('cat-1-black-M', { elastic: tired }),
          sku('cat-1-black-L', { elastic: tired }),
          sku('ai-car-1-black-M', { elastic: rested }),
          sku('ai-car-1-black-L', { elastic: rested }),
        ],
        groups: groupsOf([
          ['cat-1', 1],
          ['ai-car-1', 2],
        ]),
        activeGroup: 1,
        elasticActionId: 1977747,
      });
      expect(plan.switched).toBe(true);
      expect(plan.activeGroup).toBe(2);
      const exit = plan.items.filter((i) => i.kind === 'EXIT');
      const enter = plan.items.filter((i) => i.kind === 'ENTER');
      expect(exit.map((i) => i.offerId).sort()).toEqual([
        'cat-1-black-L',
        'cat-1-black-M',
      ]);
      // Снимают с бустинга ценой не ниже цены отдыха — так велит Ozon.
      expect(exit.every((i) => i.price >= 4290)).toBe(true);
      expect(enter.map((i) => [i.offerId, i.price, i.boost])).toEqual([
        ['ai-car-1-black-M', 3390, 55],
        ['ai-car-1-black-L', 3390, 55],
      ]);
      // Снятие раньше постановки.
      const kinds = plan.items.map((i) => i.kind);
      expect(kinds.lastIndexOf('EXIT')).toBeLessThan(kinds.indexOf('ENTER'));
    });

    it('группа подешевела ниже нужной цены, а другая отдохнула — меняем заранее', () => {
      const cheap = elastic({
        inAction: true,
        actionPrice: 2600,
        priceMinBoost: 3000,
        priceMaxBoost: 2600,
      });
      const rested = elastic({ priceMinBoost: 3900, priceMaxBoost: 3390 });
      const plan = planCarousel({
        rules: RULES,
        skus: [
          sku('cat-1-black-M', { elastic: cheap }),
          sku('ai-car-1-black-M', { elastic: rested }),
        ],
        groups: groupsOf([
          ['cat-1', 1],
          ['ai-car-1', 2],
        ]),
        activeGroup: 1,
        elasticActionId: 1977747,
      });
      expect(plan.activeGroup).toBe(2);
      expect(plan.groupReason).toContain('подешевела');
    });

    it('другие ещё не отдохнули — группа остаётся, цена идёт за порогом, но не ниже пола', () => {
      const moving = elastic({
        inAction: true,
        actionPrice: 3390,
        priceMinBoost: 3000,
        priceMaxBoost: 2300,
      });
      const plan = planCarousel({
        rules: RULES,
        skus: [
          sku('cat-1-black-M', { elastic: moving }),
          sku('ai-car-1-black-M', {
            elastic: elastic({ priceMinBoost: 2139, priceMaxBoost: 1611 }),
          }),
        ],
        groups: groupsOf([
          ['cat-1', 1],
          ['ai-car-1', 2],
        ]),
        activeGroup: 1,
        elasticActionId: 1977747,
      });
      expect(plan.activeGroup).toBe(1);
      const upd = plan.items.find((i) => i.kind === 'UPDATE')!;
      expect(upd.price).toBe(2490);
      expect(upd.price).toBeGreaterThanOrEqual(RULES.floorPrice);
    });

    it('ни один товар не ставится в акцию ниже пола', () => {
      const anyElastic = [
        elastic({ priceMinBoost: 2600, priceMaxBoost: 1200 }),
        elastic({ priceMinBoost: 5000, priceMaxBoost: 100 }),
        elastic({ priceMinBoost: 2490, priceMaxBoost: 2490 }),
      ];
      const plan = planCarousel({
        rules: { ...RULES, minEntryBoost: 0 },
        skus: anyElastic.map((e, i) => sku(`m${i}-black-M`, { elastic: e })),
        groups: groupsOf([
          ['m0', 1],
          ['m1', 1],
          ['m2', 1],
        ]),
        activeGroup: 1,
        elasticActionId: 1977747,
      });
      for (const item of plan.items) {
        if (item.kind === 'ENTER' || item.kind === 'UPDATE') {
          expect(item.price).toBeGreaterThanOrEqual(2490);
        }
      }
    });
  });
});
