import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service';
import { ReportsService } from '../reports/reports.service';
import { AdPerformanceService } from './ads/ad-performance.service';
import type { AdStats } from './ads/ad-performance';
import { lastWeeks } from './ads/ad-weekly';
import { customPeriod, periodBoundsUtc } from './metrics/analytics-period';
import { lastCompleteDay } from './report/report-generate';

/**
 * Неделя за неделей: реклама по кампаниям и прибыль бизнеса (16.12.2026).
 * Нужна журналу владельца: по нему решают, какую цену заявки и бюджет
 * держать у фото, холстов и футболок.
 *
 * Только чтение, своих формул нет: реклама — AdPerformanceService (экран
 * «Аналитика → Реклама»), прибыль — ReportsService (отчёт P&L). Поэтому
 * журнал и CRM всегда показывают одно и то же. Прошлые недели каждый раз
 * пересчитываются: заказ, оплаченный позже, дописывается в свою неделю.
 *
 *   docker compose -f docker-compose.prod.yml run --rm --no-deps -T backend \
 *     node dist/src/analytics/ads-weekly-cli.js [недель=8] [последний день]
 *
 * Печатает JSON. Личных данных в нём нет: о повторных клиентах — только число.
 */

const pickStats = (s: AdStats) => ({
  spend: s.spend,
  clicks: s.clicks,
  leads: s.leads,
  paidOrders: s.paidOrders,
  revenue: s.revenue,
  marginBeforeAds: s.marginBeforeAds,
  marginAfterAds: s.marginAfterAds,
  paidWithoutCogs: s.paidWithoutCogs,
});

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL не задан');
  const count = Number(process.argv[2] ?? 8);
  if (!Number.isInteger(count) || count < 1 || count > 60)
    throw new Error('Число недель — от 1 до 60');
  const until = process.argv[3] ?? lastCompleteDay(new Date());

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: url }),
  });
  const db = prisma as unknown as PrismaService;
  const ads = new AdPerformanceService(db);
  const reports = new ReportsService(db);
  try {
    const weeks: unknown[] = [];
    for (const w of lastWeeks(until, count)) {
      const period = customPeriod(w.from, w.to);
      const { start, endExclusive } = periodBoundsUtc(period);
      const [perf, pnl, repeat] = await Promise.all([
        ads.get(period),
        reports.pnlForRange(start, endExclusive),
        // Повторный — у того же контакта уже был более ранний заказ.
        prisma.$queryRaw<{ orders: number; repeat: number }[]>`
          WITH o AS (
            SELECT "createdAt",
              COALESCE(
                NULLIF(right(regexp_replace(COALESCE("recipientPhone", ''), '\\D', '', 'g'), 10), ''),
                NULLIF(lower(trim("urlCommunication")), '')
              ) AS contact
            FROM "OrderPhoto"
            WHERE NOT "isMarketplacePrint"
              AND "marketplaceOrderNumber" IS NULL
              AND status::text <> 'CANCELLED'
          )
          SELECT count(*)::int AS orders,
            (count(*) FILTER (WHERE EXISTS (
              SELECT 1 FROM o p
              WHERE p.contact = o.contact
                AND p."createdAt" < o."createdAt" - interval '1 day'
            )))::int AS repeat
          FROM o
          WHERE o."createdAt" >= ${start} AND o."createdAt" < ${endExclusive}`,
      ]);
      weeks.push({
        ...w,
        spendDays: perf.spendDays,
        ads: {
          total: pickStats(perf.totals),
          campaigns: perf.campaigns.map((c) => ({
            id: c.id,
            name: c.name,
            ...pickStats(c),
          })),
        },
        business: {
          orders: pnl.orderCount,
          photoOrders: pnl.photoCount,
          tshirtOrders: pnl.tshirtCount,
          canvasOrders: pnl.canvasCount,
          revenue: pnl.netRevenue,
          photoProfit: pnl.photoProfit,
          tshirtProfit: pnl.tshirtProfit,
          canvasProfit: pnl.canvasProfit,
          directAds: pnl.directAds,
          directAdsBonus: pnl.directAdsBonus,
          otherAds: pnl.marketing,
          otherExpenses: pnl.operatingExpenses - pnl.directAds - pnl.marketing,
          netProfit: pnl.netProfit,
        },
        clients: repeat[0] ?? { orders: 0, repeat: 0 },
      });
    }
    console.log(JSON.stringify({ until, weeks }));
  } finally {
    await prisma.$disconnect();
  }
}

void main().catch((e) => {
  console.error(e instanceof Error ? e.message : 'Сводка не собрана');
  process.exitCode = 1;
});
