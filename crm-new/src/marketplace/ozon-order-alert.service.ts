import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { EnumMarketplace, EnumRole } from 'src/generated/prisma/enums';
import { ALERT_LIFETIME_MS, withLateNotice } from 'src/order-photo/lead-alert';
import { PrismaService } from 'src/prisma/prisma.service';
import { TelegramService } from 'src/telegram/telegram.service';
import { MarketplaceAccountService } from './marketplace-account.service';
import { newOrders, newOrderText } from './ozon/ozon-order-alert';
import { OzonOrdersService } from './ozon/ozon-orders.service';

/**
 * Чуть дольше, чем живёт снимок списка отправлений (6 минут): каждый проход
 * видит свежие заказы, а экран и сверка отгрузок делят этот же ответ.
 */
const POLL_INTERVAL_MS = 7 * 60_000;

/**
 * Сообщает владельцу в Telegram о новых заказах Ozon.
 *
 * Сначала строка в базе, потом отправка — как у заявок с сайта: канал до
 * Telegram падает на часы, и заказ, о котором не удалось сказать сразу,
 * должен дождаться, а не потеряться.
 */
@Injectable()
export class OzonOrderAlertService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OzonOrderAlertService.name);
  private timer?: NodeJS.Timeout;
  private startupTimer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly accounts: MarketplaceAccountService,
    private readonly orders: OzonOrdersService,
    private readonly telegram: TelegramService,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.pollOnce(), POLL_INTERVAL_MS);
    // Не сразу: после запуска лимит Ozon нужен тому, кто открыл заказы.
    this.startupTimer = setTimeout(() => void this.pollOnce(), 2 * 60_000);
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
    clearTimeout(this.startupTimer);
  }

  async pollOnce(now = new Date()): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      // Кабинеты внешних продавцов — не дело владельца.
      const accounts = await this.prisma.marketplaceAccount.findMany({
        where: {
          marketplace: EnumMarketplace.OZON,
          isActive: true,
          OR: [
            { ownerId: null },
            { owner: { role: { not: EnumRole.MARKETPLACE_CLIENT } } },
          ],
        },
        select: { id: true },
      });
      for (const { id } of accounts) await this.remember(id, now);
      await this.send(now);
    } catch (error) {
      this.logger.error('Сообщения о заказах Ozon не отработали', error);
    } finally {
      this.running = false;
    }
  }

  /** Записывает новые заказы кабинета. Уже записанные не трогает. */
  private async remember(accountId: string, now: Date): Promise<void> {
    try {
      const creds = await this.accounts.credentials(accountId);
      // Параметры те же, что у экрана и сверки отгрузок: один общий снимок.
      const page = await this.orders.list(creds, {
        sinceDays: 90,
        limit: 1000,
      });
      const data = [...newOrders(page.orders, now)].map(
        ([orderNumber, postings]) => ({
          marketplaceAccountId: accountId,
          orderNumber,
          body: newOrderText(orderNumber, postings),
        }),
      );
      if (data.length === 0) return;
      await this.prisma.ozonOrderAlert.createMany({
        data,
        skipDuplicates: true,
      });
    } catch (error) {
      this.logger.warn(
        `Кабинет ${accountId}: новые заказы не проверены — ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /** Отправляет всё, что ждёт. Неудача — канал лежит: ждём следующего прохода. */
  private async send(now: Date): Promise<void> {
    const waiting = await this.prisma.ozonOrderAlert.findMany({
      where: {
        sentAt: null,
        createdAt: { gt: new Date(now.getTime() - ALERT_LIFETIME_MS) },
      },
      orderBy: { createdAt: 'asc' },
    });
    for (const alert of waiting) {
      const text = withLateNotice(alert.body, alert.createdAt, now);
      if (!(await this.telegram.sendToOwner(text))) return;
      await this.prisma.ozonOrderAlert.update({
        where: { id: alert.id },
        data: { sentAt: new Date() },
      });
    }
  }
}
