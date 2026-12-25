import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { TelegramService } from 'src/telegram/telegram.service';
import {
  telegramUsernameFromUrl,
  type GreetingStatus,
} from './client-greeting';
import {
  ARRIVAL_NOTICE_FRESH_MS,
  type PendingArrivalNotice,
} from './arrival-notice.service';
import {
  buildMarketplaceArrivalText,
  parseProducts,
} from './marketplace-client-text';
import { isClientQuietTime } from './review-reminder-rules';

/**
 * «Ваш заказ с Ozon приехал в пункт» — покупателю заказной футболки
 * («Глаза», «Папа», кастом), если он писал нам в Telegram и его ник стоит
 * в заказе (23.12.2026, просьба владельца).
 *
 * Уходит той же очередью /arrival, что и сообщения о своих посылках:
 * отправляет greeter, и для него это такой же ник и готовый текст.
 *
 * Один человек часто берёт несколько футболок отдельными заказами. Приехали
 * вместе — пишем одно сообщение со всеми, а не три подряд.
 */
const FLOOD_RETRY_MS = 60 * 60 * 1000;

type WaitingRow = Awaited<
  ReturnType<MarketplaceArrivalService['waiting']>
>[number];

@Injectable()
export class MarketplaceArrivalService {
  private readonly logger = new Logger(MarketplaceArrivalService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly telegram: TelegramService,
  ) {}

  /** Посылки в пункте, о которых покупателю ещё не написали. */
  private waiting(now: Date) {
    return this.prisma.marketplaceTracking.findMany({
      where: {
        stage: 'AT_PICKUP_POINT',
        arrivedAt: { gte: new Date(now.getTime() - ARRIVAL_NOTICE_FRESH_MS) },
        OR: [
          { arrivalNoticeStatus: null },
          {
            arrivalNoticeStatus: 'flood',
            arrivalNoticeAt: { lte: new Date(now.getTime() - FLOOD_RETRY_MS) },
          },
        ],
        order: { marketplaceDeliveredAt: null, clientTelegram: { not: null } },
      },
      orderBy: { arrivedAt: 'asc' },
      take: 200,
      select: {
        orderId: true,
        products: true,
        order: {
          select: {
            numberOrder: true,
            marketplaceOrderNumber: true,
            clientTelegram: true,
            tshirtItems: {
              select: { marketplaceArticle: true, template: true },
            },
          },
        },
      },
    });
  }

  async pending(
    limit: number,
    now = new Date(),
  ): Promise<PendingArrivalNotice[]> {
    if (limit < 1 || isClientQuietTime(now)) return [];
    const byPerson = new Map<
      string,
      { username: string; rows: WaitingRow[] }
    >();
    for (const row of await this.waiting(now)) {
      const username = telegramUsernameFromUrl(row.order.clientTelegram);
      if (!username) {
        await this.mark(row.orderId, 'not_found', now);
        continue;
      }
      const key = username.toLowerCase();
      const person = byPerson.get(key) ?? { username, rows: [] };
      person.rows.push(row);
      byPerson.set(key, person);
    }
    return [...byPerson.values()]
      .slice(0, Math.min(limit, 20))
      .map(({ username, rows }) => ({
        id: rows[0].orderId,
        numberOrder: rows[0].order.numberOrder,
        username,
        text: buildMarketplaceArrivalText(
          rows.map((r) => ({
            orderNumber: r.order.marketplaceOrderNumber ?? r.order.numberOrder,
            products: parseProducts(r.products, r.order.tshirtItems),
          })),
        ),
      }));
  }

  /**
   * Итог попытки — всем посылкам этого человека, что были в сообщении.
   * false: заказ не с площадки, отметку ставит обычная очередь.
   */
  async mark(
    orderId: string,
    status: GreetingStatus,
    now = new Date(),
  ): Promise<boolean> {
    const own = await this.prisma.marketplaceTracking.findUnique({
      where: { orderId },
      select: {
        order: { select: { numberOrder: true, clientTelegram: true } },
      },
    });
    if (!own) return false;

    const person = telegramUsernameFromUrl(
      own.order.clientTelegram,
    )?.toLowerCase();
    const together = person
      ? (await this.waiting(now)).filter(
          (row) =>
            telegramUsernameFromUrl(row.order.clientTelegram)?.toLowerCase() ===
            person,
        )
      : [];
    const ids = new Set([orderId, ...together.map((row) => row.orderId)]);
    const numbers = [
      ...new Set([
        own.order.numberOrder,
        ...together.map((row) => row.order.numberOrder),
      ]),
    ].join(', ');

    await this.prisma.marketplaceTracking.updateMany({
      where: { orderId: { in: [...ids] } },
      data: { arrivalNoticeStatus: status, arrivalNoticeAt: now },
    });

    if (status === 'sent') {
      this.logger.log(`Заказ ${numbers}: покупателю Ozon написали «в пункте»`);
      return true;
    }
    this.logger.warn(
      `Заказ ${numbers}: сообщение «в пункте» не ушло (${status})`,
    );
    if (status !== 'flood') {
      await this.telegram.sendToOwner(
        `📦 Заказ Ozon ${numbers}: посылка в пункте, но написать клиенту в Telegram не вышло (${status}). Сообщите ему сами.`,
      );
    }
    return true;
  }
}
