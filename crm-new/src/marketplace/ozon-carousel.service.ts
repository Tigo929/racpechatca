import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from 'src/generated/prisma/client';
import { PrismaService } from 'src/prisma/prisma.service';
import { TelegramService } from 'src/telegram/telegram.service';
import { MarketplaceAccountService } from './marketplace-account.service';
import { OzonApiClient, type OzonCredentials } from './ozon/ozon-api.client';
import { OzonProductCatalogService } from './ozon/ozon-product-catalog.service';
import {
  ELASTIC_ACTION_TYPE,
  assignGroups,
  isExcluded,
  modelKeyFromOffer,
  planCarousel,
  type CarouselItem,
  type CarouselPlanResult,
  type CarouselRules,
  type CarouselSku,
  type ElasticState,
  type PromoOffer,
} from './ozon/ozon-carousel';

/**
 * «Карусель» цен Ozon: каждое утро собирает пороги бустинга по всем
 * товарам, решает, какая группа стоит в акции, и готовит план. Применяет
 * план только по кнопке владельца (или сам, если включён autoApply).
 *
 * Правила — в ozon/ozon-carousel.ts; здесь только Ozon и база.
 */

/** В какие акции Ozon карусель ставит товары сверх эластичного бустинга. */
const PROMO_ACTION_TYPES = new Set(['STOCK_DISCOUNT']);
/** Ozon отдаёт товары акции страницами по 100. */
const PAGE = 100;
/** Пачка для записи: Ozon принимает до 1000, берём с запасом. */
const WRITE_BATCH = 500;
/** План старше этого применять нельзя — пороги Ozon за день уезжают. */
const PLAN_TTL_MS = 20 * 60 * 60 * 1000;
/** Планы храним полгода: по ним видно, сколько группе нужно отдыха. */
const KEEP_PLANS_DAYS = 180;

export interface CarouselSettingsView {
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

export interface CarouselPlanView {
  id: string;
  createdAt: string;
  day: string;
  status: string;
  activeGroup: number;
  summary: CarouselSummary;
  items: CarouselItem[];
  appliedAt: string | null;
  result: CarouselApplyResult | null;
}

export interface CarouselSummary {
  switched: boolean;
  groupReason: string;
  targetPrice: number;
  groups: CarouselPlanResult['groups'];
  counts: Record<CarouselItem['kind'], number>;
  /** Средняя цена и чистыми — по тем, кто будет в бустинге после плана. */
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

interface Money {
  amount?: string | number;
}
interface RawActionProduct {
  id?: number;
  price?: Money | number;
  action_price?: Money | number;
  max_action_price?: Money | number;
  current_boost?: number;
  price_min_elastic?: Money | number;
  price_max_elastic?: Money | number;
  min_boost?: number;
  max_boost?: number;
  website_prices?: { price?: Money };
}
interface RawActionProductsPage {
  products?: RawActionProduct[];
  total?: number;
  last_id?: string;
}
interface RawAction {
  id?: number;
  title?: string;
  action_type?: string;
  date_end?: string;
  potential_products_count?: number;
  participating_products_count?: number;
}
interface RawPricesPage {
  items?: {
    product_id?: number;
    offer_id?: string;
    price?: {
      price?: number | string;
      old_price?: number | string;
      min_price?: number | string;
      auto_add_to_ozon_actions_list_enabled?: boolean;
    };
  }[];
  cursor?: string;
}

const amount = (v: Money | number | undefined): number =>
  typeof v === 'number' ? v : Number(v?.amount ?? 0) || 0;

/** «Сегодня» по Москве: план — один на московский день. */
export function moscowDay(now = new Date()): string {
  return new Date(now.getTime() + 3 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
}

@Injectable()
export class OzonCarouselService {
  private readonly logger = new Logger(OzonCarouselService.name);
  private building = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: MarketplaceAccountService,
    private readonly api: OzonApiClient,
    private readonly catalog: OzonProductCatalogService,
    private readonly telegram: TelegramService,
  ) {}

  // ─── настройки ──────────────────────────────────────────────────────────

  private async settingsRow(accountId: string) {
    return (
      (await this.prisma.ozonCarouselSettings.findUnique({
        where: { marketplaceAccountId: accountId },
      })) ??
      (await this.prisma.ozonCarouselSettings.create({
        data: { marketplaceAccountId: accountId },
      }))
    );
  }

  async getSettings(accountId: string): Promise<CarouselSettingsView> {
    const s = await this.settingsRow(accountId);
    return {
      enabled: s.enabled,
      autoApply: s.autoApply,
      floorPrice: s.floorPrice,
      restPrice: s.restPrice,
      targetNet: s.targetNet,
      groupCount: s.groupCount,
      minEntryBoost: s.minEntryBoost,
      variablePercent: s.variableBasisPoints / 100,
      fixedCost: s.fixedCost,
      excludedPrefixes: s.excludedPrefixes,
      activeGroup: s.activeGroup,
      activeSince: s.activeSince?.toISOString() ?? null,
    };
  }

  async updateSettings(
    accountId: string,
    dto: Partial<Omit<CarouselSettingsView, 'activeSince'>>,
  ): Promise<CarouselSettingsView> {
    const s = await this.settingsRow(accountId);
    const floor = dto.floorPrice ?? s.floorPrice;
    const rest = dto.restPrice ?? s.restPrice;
    if (floor >= rest) {
      throw new BadRequestException(
        'Минимальная цена должна быть ниже цены отдыха.',
      );
    }
    if (dto.groupCount !== undefined && dto.groupCount !== s.groupCount) {
      // Другое число групп — другая раскладка: старая перестаёт иметь смысл.
      await this.prisma.ozonCarouselModel.deleteMany({
        where: { settingsId: s.id },
      });
    }
    await this.prisma.ozonCarouselSettings.update({
      where: { id: s.id },
      data: {
        enabled: dto.enabled,
        autoApply: dto.autoApply,
        floorPrice: dto.floorPrice,
        restPrice: dto.restPrice,
        targetNet: dto.targetNet,
        groupCount: dto.groupCount,
        minEntryBoost: dto.minEntryBoost,
        variableBasisPoints:
          dto.variablePercent !== undefined
            ? Math.round(dto.variablePercent * 100)
            : undefined,
        fixedCost: dto.fixedCost,
        excludedPrefixes: dto.excludedPrefixes,
        activeGroup:
          dto.activeGroup !== undefined && dto.activeGroup !== s.activeGroup
            ? dto.activeGroup
            : undefined,
        activeSince:
          dto.activeGroup !== undefined && dto.activeGroup !== s.activeGroup
            ? new Date()
            : undefined,
      },
    });
    return this.getSettings(accountId);
  }

  // ─── экран ──────────────────────────────────────────────────────────────

  async overview(accountId: string): Promise<{
    settings: CarouselSettingsView;
    plan: CarouselPlanView | null;
    history: { day: string; status: string; activeGroup: number }[];
  }> {
    const s = await this.settingsRow(accountId);
    const [plan, history] = await Promise.all([
      this.prisma.ozonCarouselPlan.findFirst({
        where: { settingsId: s.id, status: { not: 'SUPERSEDED' } },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.ozonCarouselPlan.findMany({
        where: { settingsId: s.id, status: { not: 'SUPERSEDED' } },
        orderBy: { createdAt: 'desc' },
        take: 30,
        select: { day: true, status: true, activeGroup: true },
      }),
    ]);
    return {
      settings: await this.getSettings(accountId),
      plan: plan ? this.toView(plan) : null,
      history,
    };
  }

  private toView(p: {
    id: string;
    createdAt: Date;
    day: string;
    status: string;
    activeGroup: number;
    summary: Prisma.JsonValue;
    items: Prisma.JsonValue;
    appliedAt: Date | null;
    result: Prisma.JsonValue;
  }): CarouselPlanView {
    return {
      id: p.id,
      createdAt: p.createdAt.toISOString(),
      day: p.day,
      status: p.status,
      activeGroup: p.activeGroup,
      summary: p.summary as unknown as CarouselSummary,
      items: p.items as unknown as CarouselItem[],
      appliedAt: p.appliedAt?.toISOString() ?? null,
      result: (p.result as unknown as CarouselApplyResult) ?? null,
    };
  }

  // ─── план ───────────────────────────────────────────────────────────────

  /**
   * Собрать план на сегодня. Прежний непримененный план дня уходит в
   * SUPERSEDED: применять устаревшие пороги нельзя.
   */
  async buildPlan(accountId: string): Promise<CarouselPlanView> {
    if (this.building.has(accountId)) {
      throw new BadRequestException('План уже считается — подождите минуту.');
    }
    this.building.add(accountId);
    try {
      return await this.build(accountId);
    } finally {
      this.building.delete(accountId);
    }
  }

  private async build(accountId: string): Promise<CarouselPlanView> {
    const settings = await this.settingsRow(accountId);
    const creds = await this.accounts.credentials(accountId);
    const rules: CarouselRules = {
      floorPrice: settings.floorPrice,
      restPrice: settings.restPrice,
      targetNet: settings.targetNet,
      groupCount: settings.groupCount,
      minEntryBoost: settings.minEntryBoost,
      variableShare: settings.variableBasisPoints / 10_000,
      fixedCost: settings.fixedCost,
      excludedPrefixes: settings.excludedPrefixes
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean),
    };

    const { skus, elasticActionId, labels } = await this.collect(creds);

    // Группы: по моделям, ходовые — поровну.
    const ordersByModel = new Map<string, number>();
    for (const s of skus) {
      if (isExcluded(s.offerId, rules.excludedPrefixes)) continue;
      ordersByModel.set(
        s.modelKey,
        (ordersByModel.get(s.modelKey) ?? 0) + s.orders30d,
      );
    }
    const known = await this.prisma.ozonCarouselModel.findMany({
      where: { settingsId: settings.id },
    });
    const groups = assignGroups(
      [...ordersByModel].map(([key, orders]) => ({ key, orders })),
      new Map(known.map((m) => [m.modelKey, m.groupNo])),
      rules.groupCount,
    );
    const knownKeys = new Set(known.map((m) => m.modelKey));
    const fresh = [...groups].filter(([key]) => !knownKeys.has(key));
    if (fresh.length) {
      await this.prisma.ozonCarouselModel.createMany({
        data: fresh.map(([modelKey, groupNo]) => ({
          settingsId: settings.id,
          modelKey,
          label: labels.get(modelKey) ?? modelKey,
          groupNo,
        })),
        skipDuplicates: true,
      });
    }

    const result = planCarousel({
      rules,
      skus,
      groups,
      activeGroup: settings.activeGroup,
      elasticActionId,
    });

    const summary = this.summarize(result, skus, rules, elasticActionId);
    const day = moscowDay();
    const snapshot = skus.map((s) => ({
      o: s.offerId,
      p: s.productId,
      g: groups.get(s.modelKey) ?? null,
      price: s.price,
      min: s.minPrice,
      in: s.elastic?.inAction ?? false,
      ap: s.elastic?.actionPrice ?? null,
      p15: s.elastic?.priceMinBoost ?? null,
      p55: s.elastic?.priceMaxBoost ?? null,
      b: s.elastic?.currentBoost ?? null,
      buyer: s.elastic?.buyerPrice ?? null,
      orders: s.orders30d,
    }));

    const [, plan] = await this.prisma.$transaction([
      this.prisma.ozonCarouselPlan.updateMany({
        where: { settingsId: settings.id, day, status: 'PROPOSED' },
        data: { status: 'SUPERSEDED' },
      }),
      this.prisma.ozonCarouselPlan.create({
        data: {
          settingsId: settings.id,
          day,
          activeGroup: result.activeGroup,
          summary: summary as unknown as Prisma.InputJsonValue,
          items: result.items as unknown as Prisma.InputJsonValue,
          snapshot: snapshot,
          // Пустой план применять нечего — сразу отмечаем.
          status: result.items.length ? 'PROPOSED' : 'APPLIED',
          appliedAt: result.items.length ? null : new Date(),
          appliedBy: result.items.length ? null : 'нечего менять',
        },
      }),
    ]);

    await this.prisma.ozonCarouselPlan.deleteMany({
      where: {
        settingsId: settings.id,
        createdAt: { lt: new Date(Date.now() - KEEP_PLANS_DAYS * 86_400_000) },
      },
    });

    this.logger.log(
      `Карусель ${accountId}: план ${day} — ${result.items.length} действий, группа ${result.activeGroup}`,
    );
    return this.toView(plan);
  }

  private summarize(
    result: CarouselPlanResult,
    skus: CarouselSku[],
    rules: CarouselRules,
    elasticActionId: number,
  ): CarouselSummary {
    const counts: CarouselSummary['counts'] = {
      PRICE_RULES: 0,
      EXIT: 0,
      UPDATE: 0,
      ENTER: 0,
      PROMO: 0,
    };
    for (const i of result.items) counts[i.kind] += 1;

    // Кто будет в бустинге после плана: уже стоящие и не снятые + новые.
    const exiting = new Set(
      result.items.filter((i) => i.kind === 'EXIT').map((i) => i.productId),
    );
    const updated = new Map(
      result.items
        .filter((i) => i.kind === 'UPDATE' || i.kind === 'ENTER')
        .map((i) => [i.productId, i.price]),
    );
    const prices: number[] = [];
    for (const s of skus) {
      const next = updated.get(s.productId);
      if (next !== undefined) prices.push(next);
      else if (s.elastic?.inAction && !exiting.has(s.productId)) {
        prices.push(s.elastic.actionPrice);
      }
    }
    const avg = prices.length
      ? Math.round(prices.reduce((a, b) => a + b, 0) / prices.length)
      : null;
    return {
      switched: result.switched,
      groupReason: result.groupReason,
      targetPrice: result.targetPrice,
      groups: result.groups,
      counts,
      avgActionPrice: avg,
      avgNet:
        avg === null
          ? null
          : Math.round(avg * (1 - rules.variableShare) - rules.fixedCost),
      skus: skus.length,
      excluded: skus.filter((s) =>
        isExcluded(s.offerId, rules.excludedPrefixes),
      ).length,
      elasticActionId,
    };
  }

  /** Всё, что нужно для решения: цены, пороги бустинга, акции, спрос. */
  private async collect(creds: OzonCredentials): Promise<{
    skus: CarouselSku[];
    elasticActionId: number;
    labels: Map<string, string>;
  }> {
    const [products, prices, actions] = await Promise.all([
      this.catalog.listProducts(creds),
      this.allPrices(creds),
      this.api.get<{ result?: RawAction[] }>(creds, '/v1/actions'),
    ]);
    const now = Date.now();
    const live = (actions.result ?? []).filter(
      (a) => !a.date_end || new Date(a.date_end).getTime() > now,
    );
    const elasticAction = live.find(
      (a) => a.action_type === ELASTIC_ACTION_TYPE,
    );
    if (!elasticAction?.id) {
      throw new BadRequestException(
        'Ozon не отдал акцию «Эластичный бустинг» — карусели не во что ставить товары.',
      );
    }
    const elasticId = elasticAction.id;

    const [elasticIn, elasticCand] = await Promise.all([
      this.actionProducts(creds, '/v2/actions/products', elasticId),
      this.actionProducts(creds, '/v2/actions/candidates', elasticId),
    ]);

    const promoActions = live.filter(
      (a) =>
        a.id &&
        PROMO_ACTION_TYPES.has(a.action_type ?? '') &&
        ((a.potential_products_count ?? 0) > 0 ||
          (a.participating_products_count ?? 0) > 0),
    );
    const promos = new Map<number, PromoOffer[]>();
    for (const a of promoActions) {
      const [inA, cand] = await Promise.all([
        this.actionProducts(creds, '/v2/actions/products', a.id!),
        this.actionProducts(creds, '/v2/actions/candidates', a.id!),
      ]);
      const add = (p: RawActionProduct, participating: boolean) => {
        if (!p.id) return;
        const list = promos.get(p.id) ?? [];
        list.push({
          actionId: a.id!,
          title: a.title ?? `Акция ${a.id}`,
          maxActionPrice: amount(p.max_action_price),
          participating,
        });
        promos.set(p.id, list);
      };
      inA.forEach((p) => add(p, true));
      cand.forEach((p) => add(p, false));
    }

    const elastic = new Map<number, ElasticState>();
    const put = (p: RawActionProduct, inAction: boolean) => {
      if (!p.id) return;
      elastic.set(p.id, {
        inAction,
        actionPrice: amount(p.action_price),
        priceMinBoost:
          amount(p.price_min_elastic) || amount(p.max_action_price),
        priceMaxBoost: amount(p.price_max_elastic),
        minBoost: p.min_boost ?? 15,
        maxBoost: p.max_boost ?? 55,
        currentBoost: p.current_boost ?? 0,
        buyerPrice: amount(p.website_prices?.price) || null,
      });
    };
    elasticCand.forEach((p) => put(p, false));
    elasticIn.forEach((p) => put(p, true));

    const priceById = new Map(prices.map((p) => [p.productId, p]));
    const skus: CarouselSku[] = [];
    const labels = new Map<string, string>();
    for (const p of products) {
      if (p.archived || !p.productId) continue;
      const pr = priceById.get(p.productId);
      const modelKey = p.modelId
        ? `ozon-${p.modelId}`
        : modelKeyFromOffer(p.offerId);
      if (!labels.has(modelKey))
        labels.set(modelKey, modelKeyFromOffer(p.offerId));
      skus.push({
        productId: p.productId,
        offerId: p.offerId,
        modelKey,
        price: pr?.price ?? p.price,
        oldPrice: pr?.oldPrice ?? p.oldPrice,
        minPrice: pr?.minPrice ?? p.minPrice,
        autoAddEnabled: pr?.autoAdd ?? false,
        orders30d: p.orderedUnits30d,
        elastic: elastic.get(p.productId) ?? null,
        promos: promos.get(p.productId) ?? [],
      });
    }
    return { skus, elasticActionId: elasticId, labels };
  }

  private async actionProducts(
    creds: OzonCredentials,
    path: string,
    actionId: number,
  ): Promise<RawActionProduct[]> {
    const out: RawActionProduct[] = [];
    let lastId = '';
    for (let page = 0; page < 30; page += 1) {
      const res = await this.api.post<RawActionProductsPage>(creds, path, {
        action_id: actionId,
        limit: PAGE,
        last_id: lastId,
      });
      const items = res.products ?? [];
      out.push(...items);
      lastId = res.last_id ?? '';
      if (!items.length || !lastId || out.length >= (res.total ?? 0)) break;
    }
    return out;
  }

  private async allPrices(creds: OzonCredentials): Promise<
    {
      productId: number;
      price: number;
      oldPrice: number;
      minPrice: number;
      autoAdd: boolean;
    }[]
  > {
    const out: {
      productId: number;
      price: number;
      oldPrice: number;
      minPrice: number;
      autoAdd: boolean;
    }[] = [];
    let cursor = '';
    for (let page = 0; page < 10; page += 1) {
      const res = await this.api.post<RawPricesPage>(
        creds,
        '/v5/product/info/prices',
        { filter: { visibility: 'ALL' }, limit: 1000, cursor },
      );
      for (const i of res.items ?? []) {
        if (!i.product_id) continue;
        out.push({
          productId: i.product_id,
          price: Number(i.price?.price ?? 0),
          oldPrice: Number(i.price?.old_price ?? 0),
          minPrice: Number(i.price?.min_price ?? 0),
          autoAdd: Boolean(i.price?.auto_add_to_ozon_actions_list_enabled),
        });
      }
      cursor = res.cursor ?? '';
      if (!cursor || !(res.items ?? []).length) break;
    }
    return out;
  }

  // ─── применение ─────────────────────────────────────────────────────────

  async apply(
    accountId: string,
    planId: string,
    who: string,
  ): Promise<CarouselPlanView> {
    const settings = await this.settingsRow(accountId);
    const plan = await this.prisma.ozonCarouselPlan.findFirst({
      where: { id: planId, settingsId: settings.id },
    });
    if (!plan) throw new NotFoundException('План не найден.');
    if (plan.status !== 'PROPOSED') {
      throw new BadRequestException(
        'Этот план уже применён или заменён новым.',
      );
    }
    if (Date.now() - plan.createdAt.getTime() > PLAN_TTL_MS) {
      throw new BadRequestException(
        'План устарел: пороги Ozon за это время сдвинулись. Пересчитайте.',
      );
    }
    const creds = await this.accounts.credentials(accountId);
    // Сразу помечаем, чтобы второй клик не отправил то же самое ещё раз.
    const claimed = await this.prisma.ozonCarouselPlan.updateMany({
      where: { id: plan.id, status: 'PROPOSED' },
      data: { status: 'APPLYING' },
    });
    if (claimed.count === 0) {
      throw new BadRequestException('План уже применяется.');
    }

    const items = plan.items as unknown as CarouselItem[];
    let result: CarouselApplyResult;
    try {
      result = await this.send(creds, items);
    } catch (e) {
      result = {
        accepted: 0,
        rejected: [],
        errors: [e instanceof Error ? e.message : String(e)],
      };
    }

    const status =
      result.errors.length && result.accepted === 0
        ? 'FAILED'
        : result.errors.length || result.rejected.length
          ? 'PARTIAL'
          : 'APPLIED';
    const updated = await this.prisma.ozonCarouselPlan.update({
      where: { id: plan.id },
      data: {
        status,
        appliedAt: new Date(),
        appliedBy: who,
        result: result as unknown as Prisma.InputJsonValue,
      },
    });
    if (status !== 'FAILED' && plan.activeGroup !== settings.activeGroup) {
      await this.prisma.ozonCarouselSettings.update({
        where: { id: settings.id },
        data: { activeGroup: plan.activeGroup, activeSince: new Date() },
      });
    } else if (status !== 'FAILED' && !settings.activeSince) {
      await this.prisma.ozonCarouselSettings.update({
        where: { id: settings.id },
        data: { activeSince: new Date() },
      });
    }
    this.logger.log(
      `Карусель ${accountId}: план ${plan.day} применён (${status}): принято ${result.accepted}, отклонено ${result.rejected.length}`,
    );
    return this.toView(updated);
  }

  /** Отправить действия в Ozon по порядку: цены, снятие, постановка. */
  private async send(
    creds: OzonCredentials,
    items: CarouselItem[],
  ): Promise<CarouselApplyResult> {
    const out: CarouselApplyResult = { accepted: 0, rejected: [], errors: [] };

    // 1. Цены: минимальная = пол, автодобавление Ozon выключено.
    const priceItems = items.filter((i) => i.kind === 'PRICE_RULES');
    for (let k = 0; k < priceItems.length; k += WRITE_BATCH) {
      const batch = priceItems.slice(k, k + WRITE_BATCH);
      try {
        const res = await this.api.post<{
          result?: {
            product_id?: number;
            offer_id?: string;
            updated?: boolean;
            errors?: { message?: string; code?: string }[];
          }[];
        }>(creds, '/v1/product/import/prices', {
          prices: batch.map((i) => ({
            product_id: i.productId,
            offer_id: i.offerId,
            price: String(i.price),
            old_price: String(i.oldPrice ?? 0),
            min_price: String(i.minPrice ?? 0),
            currency_code: 'RUB',
            auto_add_to_ozon_actions_list_enabled: 'DISABLED',
            min_price_for_auto_actions_enabled: true,
          })),
        });
        for (const r of res.result ?? []) {
          if (r.updated) out.accepted += 1;
          else {
            out.rejected.push({
              offerId: r.offer_id ?? String(r.product_id ?? ''),
              kind: 'PRICE_RULES',
              reason:
                r.errors?.[0]?.message ?? r.errors?.[0]?.code ?? 'не принято',
            });
          }
        }
      } catch (e) {
        out.errors.push(`Цены: ${e instanceof Error ? e.message : String(e)}`);
      }
    }

    // 2–4. Акции: снятие, обновление, постановка — одним методом Ozon.
    const actionItems = items.filter((i) => i.kind !== 'PRICE_RULES');
    const byAction = new Map<number, CarouselItem[]>();
    for (const kind of ['EXIT', 'UPDATE', 'ENTER', 'PROMO'] as const) {
      for (const i of actionItems.filter((x) => x.kind === kind)) {
        const list = byAction.get(i.actionId) ?? [];
        list.push(i);
        byAction.set(i.actionId, list);
      }
    }
    for (const [actionId, list] of byAction) {
      for (let k = 0; k < list.length; k += WRITE_BATCH) {
        const batch = list.slice(k, k + WRITE_BATCH);
        const byProduct = new Map(batch.map((i) => [String(i.productId), i]));
        try {
          const res = await this.api.post<{
            active_product_ids?: (number | string)[];
            rejected?: { product_id?: number | string; reason?: string }[];
            result?: {
              product_ids?: (number | string)[];
              rejected?: { product_id?: number | string; reason?: string }[];
            };
          }>(creds, '/v1/actions/products/update', {
            action_id: actionId,
            products: batch.map((i) => ({
              product_id: i.productId,
              action_price: { amount: String(i.price), currency: 'RUB' },
              stock: '0',
            })),
          });
          const rejected = res.rejected ?? res.result?.rejected ?? [];
          for (const r of rejected) {
            const item = byProduct.get(String(r.product_id ?? ''));
            out.rejected.push({
              offerId: item?.offerId ?? String(r.product_id ?? ''),
              kind: item?.kind ?? 'ACTION',
              reason: r.reason ?? 'не принято',
            });
          }
          out.accepted += batch.length - rejected.length;
        } catch (e) {
          out.errors.push(
            `Акция ${actionId}: ${e instanceof Error ? e.message : String(e)}`,
          );
        }
      }
    }
    return out;
  }

  // ─── каждый день ────────────────────────────────────────────────────────

  /**
   * Утренний проход: план на сегодня для каждого кабинета с включённой
   * каруселью, если его ещё нет. Сообщение владельцу — только когда есть
   * что менять.
   */
  async dailyTick(): Promise<void> {
    const all = await this.prisma.ozonCarouselSettings.findMany({
      where: {
        enabled: true,
        account: { isActive: true, marketplace: 'OZON' },
      },
      select: { id: true, marketplaceAccountId: true, autoApply: true },
    });
    const day = moscowDay();
    for (const s of all) {
      const exists = await this.prisma.ozonCarouselPlan.findFirst({
        where: { settingsId: s.id, day, status: { not: 'SUPERSEDED' } },
        select: { id: true },
      });
      if (exists) continue;
      try {
        let plan = await this.buildPlan(s.marketplaceAccountId);
        if (s.autoApply && plan.status === 'PROPOSED') {
          plan = await this.apply(s.marketplaceAccountId, plan.id, 'карусель');
        }
        await this.notify(plan);
      } catch (e) {
        this.logger.error(
          `Карусель ${s.marketplaceAccountId}: план не собрался — ${
            e instanceof Error ? e.message : String(e)
          }`,
        );
      }
    }
  }

  private async notify(plan: CarouselPlanView): Promise<void> {
    const c = plan.summary.counts;
    const changes = c.EXIT + c.UPDATE + c.ENTER + c.PROMO + c.PRICE_RULES;
    if (!changes) return;
    const lines = [
      `🎠 Карусель Ozon — план на ${plan.day}`,
      plan.summary.groupReason,
      '',
      c.ENTER ? `➕ В бустинг: ${c.ENTER}` : '',
      c.EXIT ? `➖ С бустинга на отдых: ${c.EXIT}` : '',
      c.UPDATE ? `↕️ Цена за порогом Ozon: ${c.UPDATE}` : '',
      c.PROMO ? `🎁 В акции Ozon: ${c.PROMO}` : '',
      c.PRICE_RULES
        ? `⚙️ Минимальная цена и автодобавление: ${c.PRICE_RULES}`
        : '',
      plan.summary.avgNet !== null
        ? `💰 В акции в среднем ${plan.summary.avgActionPrice} ₽ → ~${plan.summary.avgNet} ₽ чистыми с продажи`
        : '',
      '',
      plan.status === 'PROPOSED'
        ? 'Применить — в CRM: Маркетплейсы → Ozon → Карусель.'
        : 'Применено автоматически.',
    ].filter((l, i, a) => l !== '' || (i > 0 && a[i - 1] !== ''));
    await this.telegram.sendToOwner(lines.join('\n')).catch(() => false);
  }
}
