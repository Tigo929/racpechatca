import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { OrderEventsService } from 'src/events/order-events.service';
import { OzonAutoshipService } from './ozon-autoship.service';
import { MarketplaceAccountService } from './marketplace-account.service';
import { OzonOrdersService } from './ozon/ozon-orders.service';
import { AWAITING_ASSEMBLY, shouldShipToAssembly } from './ozon/ozon-autoship';
import { trackPosting } from './ozon/track-posting';
import { groupForStatus } from './ozon/ozon-order-status';

/**
 * «Передан в производство» → «Собрать» в кабинете Ozon, сразу.
 *
 * Сборкой занималась только сверка раз в 15 минут. Для владельца это
 * выглядело как несработавшая автоматика: он нажимал кнопку в CRM, шёл
 * в кабинет и видел отправление всё ещё в «ждёт отгрузки». Теперь то же
 * действие выполняется по событию смены статуса, а сверка остаётся
 * страховкой — на случай, когда процесс перезапустился или площадка
 * в эту минуту не ответила.
 *
 * Отправление запрашиваем поштучно (`/v3/posting/fbs/get`): сборке нужны
 * sku и количество из самой площадки, а не наши позиции. Один запрос на
 * одну передачу в производство — это дешевле, чем ждать общей сверки.
 *
 * Двух сборок одного отправления быть не может: и здесь, и в сверке
 * решение принимает `shouldShipToAssembly`, а первая же попытка ставит
 * в заказе `marketplaceShipRequestedAt`.
 *
 * После сборки перечитываем отправление и записываем его новый статус:
 * карточка заказа сразу показывает «Ожидает отгрузки» (26.12.2026).
 */
@Injectable()
export class OzonAutoshipTriggerService implements OnModuleInit {
  private readonly logger = new Logger(OzonAutoshipTriggerService.name);
  /** Кнопка шлёт событие дважды — сменой статуса и своим ожиданием. */
  private readonly running = new Map<string, Promise<void>>();
  /** Ozon собирает в фоне: статус меняется через секунду-другую. */
  private static readonly STATUS_CHECKS = 4;
  statusPauseMs = 1500;

  constructor(
    private readonly events: OrderEventsService,
    private readonly prisma: PrismaService,
    private readonly autoship: OzonAutoshipService,
    private readonly accounts: MarketplaceAccountService,
    private readonly orders: OzonOrdersService,
  ) {}

  onModuleInit(): void {
    this.events.onSentToProduction(async (event) => {
      if (!this.autoship.enabled) return;
      await this.shipOnce(event.orderId);
    });
  }

  private shipOnce(orderId: string): Promise<void> {
    const running = this.running.get(orderId);
    if (running) return running;
    const run = this.ship(orderId).finally(() => this.running.delete(orderId));
    this.running.set(orderId, run);
    return run;
  }

  private async ship(orderId: string): Promise<void> {
    const order = await this.prisma.orderPhoto.findUnique({
      where: { id: orderId },
      select: {
        id: true,
        numberOrder: true,
        status: true,
        marketplacePostingNumber: true,
        marketplaceAccountId: true,
        marketplaceShipRequestedAt: true,
        executorSentAt: true,
        marketplaceTracking: {
          select: {
            stage: true,
            status: true,
            substatus: true,
            shippedAt: true,
            arrivedAt: true,
          },
        },
      },
    });
    if (
      !order?.marketplacePostingNumber ||
      !order.marketplaceAccountId ||
      order.marketplaceShipRequestedAt
    ) {
      return;
    }

    const creds = await this.accounts.credentials(order.marketplaceAccountId);
    const posting = await this.orders.get(
      creds,
      order.marketplacePostingNumber,
    );
    if (!posting) {
      /*
       * Площадка не отдала отправление: оно могло быть отменено или
       * заведено в другом кабинете. Решать это автоматике нечем —
       * отметку не ставим, и сверка попробует позже.
       */
      this.logger.warn(
        `Заказ ${order.numberOrder}: отправление ${order.marketplacePostingNumber} не найдено в кабинете — сборку отдаём сверке`,
      );
      return;
    }

    if (
      !shouldShipToAssembly({
        status: order.status,
        marketplaceShipRequestedAt: order.marketplaceShipRequestedAt,
        marketplaceGroup: groupForStatus(posting.status),
        marketplaceStatus: posting.status,
        items: posting.items,
        warehouseId: posting.warehouseId,
        sentToContractor: Boolean(order.executorSentAt),
      })
    ) {
      return;
    }

    const result = await this.autoship.ship({
      id: order.id,
      numberOrder: order.numberOrder,
      marketplacePostingNumber: order.marketplacePostingNumber,
      marketplaceAccountId: order.marketplaceAccountId,
      posting,
    });
    if (result !== 'shipped') return;

    for (let i = 0; i < OzonAutoshipTriggerService.STATUS_CHECKS; i += 1) {
      const fresh = await this.orders.get(
        creds,
        order.marketplacePostingNumber,
      );
      if (fresh && fresh.status !== AWAITING_ASSEMBLY) {
        await trackPosting(
          this.prisma,
          order.id,
          order.marketplaceTracking,
          fresh,
        );
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, this.statusPauseMs));
    }
  }
}
