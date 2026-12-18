import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import {
  addDays,
  calendarDateIn,
  isIsoDate,
  isoToUtcDate,
  utcDateToIso,
  type DateRange,
  type IsoDate,
} from '../../metrika/analytics/metrika-dates';
import {
  periodBoundsUtc,
  type AnalyticsPeriod,
} from '../metrics/analytics-period';
import { costSettingsFrom } from '../../reports/order-cogs';
import { isAdLead } from './ad-performance';
import { AD_ORDER_SELECT, orderMargin } from './ad-performance.service';
import {
  COMPARE_DAYS,
  compareWindows,
  computeProductPerformance,
  type CompareWindows,
  type ProductPerformance,
} from './product-performance';

export interface ProductPerformanceResponse extends ProductPerformance {
  period: DateRange;
  /** Сегодняшний московский день: он ещё не закончился. */
  today: IsoDate;
  compare: CompareWindows & {
    /** Что поменяли — из реестра изменений; null — дату выбрали руками или реестр пуст. */
    changeName: string | null;
  };
  /** Последний загруженный день расхода или null. */
  spendLastDate: IsoDate | null;
  /** Когда последний раз успешно прошёл синк Метрики (ISO) или null. */
  metrikaSyncedAt: string | null;
}

/** Метки клика в снимке удалённого заказа; снимок — чужой JSON, верить ему нельзя. */
function adTagsOf(snapshot: unknown): Parameters<typeof isAdLead>[0] | null {
  const order = (snapshot as { order?: Record<string, unknown> } | null)?.order;
  if (!order) return null;
  const str = (v: unknown) => (typeof v === 'string' ? v : null);
  return {
    hasYclid: !!str(order.yclid)?.trim(),
    utmSource: str(order.utmSource),
    utmMedium: str(order.utmMedium),
  };
}

/**
 * Данные экрана «Три товара»: те же источники, что у экрана «Реклама»
 * (AdSpendDetail и заявки с сайта с меткой клика), но ещё и за неделю до и
 * неделю после изменения — эти окна могут лежать вне выбранного периода.
 * Формулы — в computeProductPerformance; здесь только чтение базы.
 */
@Injectable()
export class ProductPerformanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async get(
    period: AnalyticsPeriod,
    since?: string,
  ): Promise<ProductPerformanceResponse> {
    const today = calendarDateIn(this.now());
    const change = await this.changeDay(since, today);
    const compare = compareWindows(change.date, today);

    const ranges: DateRange[] = [period, compare.before];
    if (compare.after) ranges.push(compare.after);
    const spendWhere = ranges.map((r) => ({
      date: { gte: isoToUtcDate(r.from), lte: isoToUtcDate(r.to) },
    }));
    const createdIn = (r: DateRange) => {
      const { start, endExclusive } = periodBoundsUtc(r);
      return { gte: start, lt: endExclusive };
    };

    const [spend, orders, deleted, last, settings, sync] = await Promise.all([
      this.prisma.adSpendDetail.groupBy({
        by: ['date', 'campaignName', 'adGroupName'],
        where: { OR: spendWhere },
        _sum: { spend: true, clicks: true },
      }),
      this.prisma.orderPhoto.findMany({
        where: {
          sourceOrder: 'WEBSITE',
          OR: ranges.map((r) => ({ createdAt: createdIn(r) })),
        },
        select: AD_ORDER_SELECT,
      }),
      this.prisma.orderDeletion.findMany({
        where: { restoredAt: null, orderCreatedAt: createdIn(period) },
        select: { orderCreatedAt: true, productCategory: true, snapshot: true },
      }),
      this.prisma.adSpendDetail.findFirst({
        orderBy: { date: 'desc' },
        select: { date: true },
      }),
      this.prisma.partnerSettings.findUnique({ where: { id: 'default' } }),
      this.prisma.metrikaSyncRun.findFirst({
        where: { status: 'SUCCESS', finishedAt: { not: null } },
        orderBy: { finishedAt: 'desc' },
        select: { finishedAt: true },
      }),
    ]);
    const s = costSettingsFrom(settings);

    const result = computeProductPerformance({
      period,
      compare,
      spend: spend.map((r) => ({
        date: utcDateToIso(r.date),
        campaignName: r.campaignName,
        adGroupName: r.adGroupName,
        spend: Number(r._sum.spend ?? 0),
        clicks: r._sum.clicks ?? 0,
      })),
      leads: orders
        .filter((o) =>
          isAdLead({
            hasYclid: !!o.yclid?.trim(),
            utmSource: o.utmSource,
            utmMedium: o.utmMedium,
          }),
        )
        .map((o) => ({
          date: calendarDateIn(o.createdAt),
          status: o.status,
          productCategory: o.productCategory,
          clientPaidAt: o.clientPaidAt,
          margin: orderMargin(o, s),
        })),
      deleted: deleted.flatMap((d) => {
        const tags = adTagsOf(d.snapshot);
        return tags && isAdLead(tags) && d.orderCreatedAt
          ? [
              {
                date: calendarDateIn(d.orderCreatedAt),
                productCategory: d.productCategory,
              },
            ]
          : [];
      }),
    });

    return {
      period: { from: period.from, to: period.to },
      today,
      compare: { ...compare, changeName: change.name },
      spendLastDate: last ? utcDateToIso(last.date) : null,
      metrikaSyncedAt: sync?.finishedAt?.toISOString() ?? null,
      ...result,
    };
  }

  /** Дата из запроса; иначе последнее изменение рекламы из реестра; иначе неделя назад. */
  private async changeDay(
    since: string | undefined,
    today: IsoDate,
  ): Promise<{ date: IsoDate; name: string | null }> {
    if (since) {
      if (!isIsoDate(since) || since > today) {
        throw new BadRequestException(
          'Дата изменения должна быть в формате YYYY-MM-DD и не позже сегодня',
        );
      }
      return { date: since, name: null };
    }
    const last = await this.prisma.analyticsChange.findFirst({
      where: {
        changeType: 'MARKETING',
        status: { in: ['ACTIVE', 'COMPLETED'] },
        startedAt: { lte: this.now() },
      },
      orderBy: { startedAt: 'desc' },
      select: { name: true, startedAt: true },
    });
    return last
      ? { date: calendarDateIn(last.startedAt), name: last.name }
      : { date: addDays(today, -COMPARE_DAYS), name: null };
  }
}
