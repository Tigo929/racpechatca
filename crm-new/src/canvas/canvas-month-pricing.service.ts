import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { EnumExpenseCategory, EnumProductCategory, EnumStatus } from 'src/generated/prisma/enums';
import { PrismaService } from 'src/prisma/prisma.service';
import { canvasPositionMoney } from 'src/order-photo/canvas-addons';
import {
  CANVAS_FIXED_REGIMES,
  CANVAS_REGIME_EFFECTIVE_FROM,
  CANVAS_WHOLESALE_MONTHLY_THRESHOLD,
  canvasContractorCost,
  canvasRegimeFor,
  findCanvasProductionPrice,
  type CanvasMaterialKind,
  type CanvasPriceRegime,
} from './canvas-production-price';

/**
 * Рубильник цены производства холстов на месяц (03.12.2026).
 *
 * Производство даёт опт, только если за календарный месяц ему передано
 * 10 заказов холстов и больше; иначе платим «розницу минус 20 %». Набрали
 * 10 в середине месяца — весь месяц пересчитывается по опту (так решил
 * владелец: поставщики считают по итогам месяца). Исключение — месяцы из
 * CANVAS_FIXED_REGIMES: там цену назначил подрядчик, порог не действует.
 *
 * «Передан подрядчику» — заказ хоть раз встал в «У подрядчика» или дальше
 * по пути (в работе, готов, отгрузка, оплачен). Месяц — по дате первого
 * такого перехода, по московскому времени. Отменённые не считаются.
 *
 * Пересчёт — раз в 10 минут и при старте: так рубильник сам ловит и новый
 * переданный заказ, и отмену, и правку позиции, без крючков в каждом
 * месте, где меняется статус.
 */

/** Статусы, означающие «холст уже у подрядчика или дальше». */
export const CANVAS_PASSED_STATUSES: EnumStatus[] = [
  EnumStatus.SENT,
  EnumStatus.IN_PROGRESS,
  EnumStatus.PRINTED,
  EnumStatus.READY,
  EnumStatus.SHIPMENT_CREATED,
  EnumStatus.PAID,
  EnumStatus.DONE,
  EnumStatus.READY_FOR_REVIEW,
  EnumStatus.COMPLETED,
];

const MSK_OFFSET_MS = 3 * 60 * 60 * 1000;
const RECALC_EVERY_MS = 10 * 60 * 1000;

/** «2026-12» — календарный месяц даты по Москве. */
export function mskMonthKey(d: Date): string {
  const m = new Date(d.getTime() + MSK_OFFSET_MS);
  return `${m.getUTCFullYear()}-${String(m.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Границы месяца «2026-12» по Москве в UTC: [начало, конец). */
export function mskMonthBounds(key: string): { from: Date; to: Date } {
  const [y, mo] = key.split('-').map(Number) as [number, number];
  return {
    from: new Date(Date.UTC(y, mo - 1, 1) - MSK_OFFSET_MS),
    to: new Date(Date.UTC(y, mo, 1) - MSK_OFFSET_MS),
  };
}

export interface CanvasMonthRegime {
  month: string;
  passedOrders: number;
  threshold: number;
  regime: CanvasPriceRegime;
  /** Режим назначен подрядчиком: счётчик заказов на цену не влияет. */
  fixed: boolean;
}

@Injectable()
export class CanvasMonthPricingService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CanvasMonthPricingService.name);
  private timer?: NodeJS.Timeout;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test') return;
    const tick = () => {
      void this.recalcRecent().catch((e: unknown) =>
        this.logger.warn(`Пересчёт цены холстов не удался: ${String(e)}`),
      );
    };
    setTimeout(tick, 15_000);
    this.timer = setInterval(tick, RECALC_EVERY_MS);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Текущий месяц, а в первые 5 дней — и прошлый: туда ещё долетают правки. */
  async recalcRecent(now = new Date()): Promise<void> {
    const months = new Set([mskMonthKey(now)]);
    if (new Date(now.getTime() + MSK_OFFSET_MS).getUTCDate() <= 5) {
      months.add(mskMonthKey(new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000)));
    }
    for (const m of months) await this.recalcMonth(m);
  }

  /** Заказы холстов, переданные подрядчику в месяце: id и дата передачи. */
  async passedOrders(month: string): Promise<{ id: string; numberOrder: string }[]> {
    const { from, to } = mskMonthBounds(month);
    const rows = await this.prisma.orderPhoto.findMany({
      where: {
        productCategory: EnumProductCategory.CANVAS,
        status: { in: CANVAS_PASSED_STATUSES },
        // Передать могли не раньше, чем создали: срезаем заведомо старые.
        createdAt: { lt: to, gte: new Date(from.getTime() - 120 * 24 * 60 * 60 * 1000) },
      },
      select: {
        id: true,
        numberOrder: true,
        createdAt: true,
        statusHistory: {
          where: { toStatus: { in: CANVAS_PASSED_STATUSES } },
          orderBy: { createdAt: 'asc' },
          take: 1,
          select: { createdAt: true },
        },
      },
    });
    return rows
      .filter((r) => {
        const passedAt = r.statusHistory[0]?.createdAt ?? r.createdAt;
        return passedAt >= from && passedAt < to;
      })
      .map((r) => ({ id: r.id, numberOrder: r.numberOrder }));
  }

  async regimeOf(month: string): Promise<CanvasMonthRegime> {
    const passed = await this.passedOrders(month);
    return {
      month,
      passedOrders: passed.length,
      threshold: CANVAS_WHOLESALE_MONTHLY_THRESHOLD,
      regime: canvasRegimeFor(passed.length, month),
      fixed: month in CANVAS_FIXED_REGIMES,
    };
  }

  /**
   * Пересчитать себестоимость холстов месяца по его режиму. Меняются только
   * позиции из прайса (размер и материал известны); ручные цены не трогаем.
   * У оплаченных заказов вслед поправляется расход «Подрядчик по холстам».
   */
  async recalcMonth(month: string): Promise<CanvasMonthRegime & { changedOrders: number }> {
    const passed = await this.passedOrders(month);
    const regime = canvasRegimeFor(passed.length, month);
    const info = {
      month,
      passedOrders: passed.length,
      threshold: CANVAS_WHOLESALE_MONTHLY_THRESHOLD,
      regime,
      fixed: month in CANVAS_FIXED_REGIMES,
    };
    if (month < CANVAS_REGIME_EFFECTIVE_FROM || passed.length === 0) {
      return { ...info, changedOrders: 0 };
    }

    let changedOrders = 0;
    for (const order of passed) {
      const items = await this.prisma.itemCanvas.findMany({ where: { orderId: order.id } });
      let changed = false;
      for (const item of items) {
        if (!item.sizeKey || !item.material || !findCanvasProductionPrice(item.sizeKey)) continue;
        const price = canvasContractorCost(item.sizeKey, item.material as CanvasMaterialKind, regime);
        if (price <= 0 || price === item.contractorPrice) continue;
        const money = canvasPositionMoney({
          quantity: item.quantity,
          clientPrice: item.clientPrice,
          contractorPrice: price,
          addons: item,
        });
        await this.prisma.itemCanvas.update({
          where: { id: item.id },
          data: { contractorPrice: price, ...money },
        });
        changed = true;
      }
      if (!changed) continue;
      changedOrders += 1;
      await this.syncExpense(order.id, order.numberOrder);
    }
    if (changedOrders > 0) {
      this.logger.log(
        `Холсты ${month}: передано ${passed.length} — режим ${regime}, пересчитано заказов: ${changedOrders}`,
      );
    }
    return { ...info, changedOrders };
  }

  /** Расход «Подрядчик по холстам» оплаченного заказа — по новой себестоимости. */
  private async syncExpense(orderId: string, numberOrder: string): Promise<void> {
    const expense = await this.prisma.expenseOrder.findFirst({
      where: { orderId, category: EnumExpenseCategory.CANVAS_CONTRACTOR },
    });
    if (!expense) return;
    const items = await this.prisma.itemCanvas.findMany({
      where: { orderId },
      select: { contractorCostPosition: true, profitPosition: true },
    });
    const cost = items.reduce((s, i) => s + (i.contractorCostPosition ?? 0), 0);
    const profit = items.reduce((s, i) => s + (i.profitPosition ?? 0), 0);
    await this.prisma.expenseOrder.update({
      where: { id: expense.id },
      data: { amount: cost, note: `Подрядчик по холстам: заказ ${numberOrder} (маржа ${profit} ₽)` },
    });
  }
}
