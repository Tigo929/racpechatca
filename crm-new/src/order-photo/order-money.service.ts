import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { costSettingsFrom } from 'src/reports/order-cogs';
import { isMarketplaceTshirt } from './marketplace-tshirt';
import { orderMoney, type OrderMoney } from './order-money';

/** Расчёт «клиент платит → отдаю → остаётся мне» для карточки заказа. */
@Injectable()
export class OrderMoneyService {
  constructor(private readonly prisma: PrismaService) {}

  /** `null` — у заказа с площадки: его деньги считает она. */
  async forOrder(id: string): Promise<OrderMoney | null> {
    const [order, settings] = await Promise.all([
      this.prisma.orderPhoto.findUnique({
        where: { id },
        select: {
          status: true,
          productCategory: true,
          isMarketplacePrint: true,
          deliveryMethod: true,
          deliveryMkadKm: true,
          deliveryCost: true,
          designDevelopmentCost: true,
          urgencyFee: true,
          discountAmount: true,
          ozonShipment: {
            select: {
              actualCost: true,
              estimatedCost: true,
              estimatedInsurance: true,
              status: true,
            },
          },
          items: {
            select: {
              formatPaper: true,
              quantity: true,
              pricePosition: true,
              printOnClientItem: true,
              thermalCost: true,
              partnerPayout: true,
              partnerRateBasisPoints: true,
            },
          },
          tshirtItems: {
            select: {
              pricePosition: true,
              quantity: true,
              designCost: true,
              thermalCost: true,
              blankCost: true,
              clientItem: true,
            },
          },
          canvasItems: {
            select: { pricePosition: true, contractorCostPosition: true },
          },
          accruals: {
            where: { status: { not: 'REVERSED' } },
            select: { salaryAmount: true },
          },
          executor: { select: { role: true, rateBasisPoints: true } },
        },
      }),
      this.prisma.partnerSettings.findUnique({ where: { id: 'default' } }),
    ]);
    if (!order) throw new NotFoundException('Заказ не найден');
    if (isMarketplaceTshirt(order)) return null;
    return orderMoney(order, costSettingsFrom(settings));
  }
}
