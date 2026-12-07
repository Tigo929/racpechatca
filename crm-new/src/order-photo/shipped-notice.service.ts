import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { TelegramService } from 'src/telegram/telegram.service';
import {
  telegramUsernameFromUrl,
  type GreetingStatus,
} from './client-greeting';
import { formatPhoneForDisplay, normalizePhone } from './communication-url';
import { reviewTelegramContact } from './client-review.service';

/**
 * «Ваш заказ отгружен — посылка едет в пункт Ozon» (07.12.2026, просьба
 * владельца).
 *
 * Клиенты пишут «когда отгрузите?» и «где посылка?». Как только Ozon принял
 * посылку (статус IN_TRANSIT), клиенту в той же переписке уходит: заказ
 * отгружен, когда ориентировочно будет в пункте (план Ozon), что следить
 * можно в приложении Ozon по телефону из заявки и что о прибытии мы напишем
 * сами (arrival-notice.service.ts).
 *
 * Telegram отправляет живой аккаунт (greeter, очередь /shipped), MAX —
 * очередь client-max.service.ts по команде владельца.
 */

export interface PendingShippedNotice {
  id: string;
  numberOrder: string;
  username: string;
  text: string;
}

/**
 * Только недавно отгруженные: сообщение «отгружен» через два дня после
 * отгрузки уже не новость, а посылка вот-вот будет в пункте.
 */
export const SHIPPED_NOTICE_FRESH_MS = 24 * 60 * 60 * 1000;
const FLOOD_RETRY_MS = 60 * 60 * 1000;

const MSK = 'Europe/Moscow';

/**
 * «🗓 Ориентировочно будет в пункте к 9 декабря (вторник)». Дата — по
 * Москве. Прошедшую не называем: посылка опаздывает, и старая дата клиента
 * только запутает (Ozon обычно сдвигает её сам, но не всегда сразу).
 */
export function plannedDeliveryLine(
  at: Date | null | undefined,
  now = new Date(),
): string | null {
  if (!at || Number.isNaN(at.getTime())) return null;
  const day = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: MSK });
  if (day(at) < day(now)) return null;
  const date = at.toLocaleDateString('ru-RU', {
    timeZone: MSK,
    day: 'numeric',
    month: 'long',
  });
  const weekday = at.toLocaleDateString('ru-RU', {
    timeZone: MSK,
    weekday: 'long',
  });
  return `🗓 Ориентировочно будет в пункте к ${date} (${weekday})`;
}

export function buildShippedNoticeText(
  order: {
    numberOrder: string;
    /** Номер заказа Ozon: по нему клиент найдёт посылку (04.12.2026). */
    postingNumber?: string | null;
    pickupPointAddress?: string | null;
    plannedDeliveryAt?: Date | null;
    /** Телефон, на который оформлена доставка Ozon. */
    recipientPhone?: string | null;
  },
  now = new Date(),
): string {
  const posting = order.postingNumber?.trim();
  const lines = [
    posting
      ? '🚚 Ваш заказ отгружен — посылка едет в пункт выдачи Ozon!'
      : `🚚 Ваш заказ ${order.numberOrder} отгружен — посылка едет в пункт выдачи Ozon!`,
  ];
  const details: string[] = [];
  // В обратных кавычках: greeter шлёт с разметкой Telegram, номер
  // становится моноширинным и копируется одним нажатием.
  if (posting) details.push(`🔢 Номер заказа Ozon: \`${posting}\``);
  const address = order.pickupPointAddress?.trim();
  if (address) details.push(`📍 ${address}`);
  const eta = plannedDeliveryLine(order.plannedDeliveryAt, now);
  if (eta) details.push(eta);
  if (details.length) lines.push('', ...details);

  const normalized = order.recipientPhone
    ? normalizePhone(order.recipientPhone)
    : null;
  lines.push(
    '',
    normalized
      ? `📱 Следить за посылкой можно в приложении Ozon — по номеру телефона ${formatPhoneForDisplay(normalized)}, который указан в заявке.`
      : '📱 Следить за посылкой можно в приложении Ozon — по номеру телефона, на который оформлена доставка.',
    '🔔 А когда посылка приедет в пункт, мы сами напишем вам здесь.',
  );
  return lines.join('\n');
}

@Injectable()
export class ShippedNoticeService {
  private readonly logger = new Logger(ShippedNoticeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly telegram: TelegramService,
  ) {}

  async pending(limit: number): Promise<PendingShippedNotice[]> {
    const now = new Date();
    const rows = await this.prisma.ozonShipment.findMany({
      where: {
        // Уже в пункте — сообщать «едет» поздно: уйдёт «прибыл».
        status: 'IN_TRANSIT',
        shippedAt: { gte: new Date(now.getTime() - SHIPPED_NOTICE_FRESH_MS) },
        OR: [
          { shippedNoticeStatus: null },
          {
            shippedNoticeStatus: 'flood',
            shippedNoticeAt: { lte: new Date(now.getTime() - FLOOD_RETRY_MS) },
          },
        ],
        order: {
          OR: [
            { clientTelegram: { not: null } },
            {
              communicationPlatform: 'TELEGRAM',
              urlCommunication: { not: '' },
            },
          ],
        },
      },
      orderBy: { shippedAt: 'asc' },
      take: 50,
      select: {
        orderId: true,
        postingNumber: true,
        plannedDeliveryAt: true,
        order: {
          select: {
            numberOrder: true,
            clientTelegram: true,
            communicationPlatform: true,
            urlCommunication: true,
            pickupPointAddress: true,
            recipientPhone: true,
          },
        },
      },
    });

    const items: PendingShippedNotice[] = [];
    const max = Math.max(1, Math.min(limit, 20));
    for (const row of rows) {
      const username = telegramUsernameFromUrl(
        reviewTelegramContact(row.order),
      );
      if (!username) {
        await this.mark(row.orderId, 'not_found');
        continue;
      }
      if (items.length >= max) break;
      items.push({
        id: row.orderId,
        numberOrder: row.order.numberOrder,
        username,
        text: buildShippedNoticeText(
          {
            ...row.order,
            postingNumber: row.postingNumber,
            plannedDeliveryAt: row.plannedDeliveryAt,
          },
          now,
        ),
      });
    }
    return items;
  }

  /**
   * Итог попытки. Удача — тихо. Отказ — владельцу: клиент не знает, что
   * посылка уже едет, и напишет сам.
   */
  async mark(orderId: string, status: GreetingStatus): Promise<void> {
    const shipment = await this.prisma.ozonShipment.update({
      where: { orderId },
      data: { shippedNoticeStatus: status, shippedNoticeAt: new Date() },
      select: { order: { select: { numberOrder: true } } },
    });
    const number = shipment.order.numberOrder;
    if (status === 'sent') {
      this.logger.log(`Заказ ${number}: клиенту написали, что заказ отгружен`);
      return;
    }
    this.logger.warn(
      `Заказ ${number}: сообщение «заказ отгружен» не ушло (${status})`,
    );
    if (status === 'flood') return; // повторим сами через час
    await this.telegram.sendToOwner(
      `🚚 Заказ ${number}: Ozon принял посылку, но написать клиенту в Telegram, что заказ отгружен, не вышло (${status}). Сообщите ему сами.`,
    );
  }
}
