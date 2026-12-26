import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { TelegramService } from 'src/telegram/telegram.service';
import {
  telegramUsernameFromUrl,
  type GreetingStatus,
} from './client-greeting';
import { reviewTelegramContact } from './client-review.service';
import { formatPhoneForDisplay, normalizePhone } from './communication-url';

/**
 * «Ваш заказ прибыл в пункт Ozon — можно забирать» (30.11.2026, просьба
 * владельца).
 *
 * Ozon сам шлёт уведомление покупателю, но не всегда: оно уходит на номер,
 * на который оформлена доставка, и человек его пропускает. Сообщение от нас
 * в той же переписке, где он делал заказ, читают.
 *
 * Пока только Telegram: туда пишет живой аккаунт (greeter), как и просьбы
 * об отзыве. В MAX и Авито из фона не написать — там клиент узнаёт от Ozon.
 */

export interface PendingArrivalNotice {
  id: string;
  numberOrder: string;
  username: string;
  text: string;
}

/**
 * Только недавние прибытия. Без этого первый же запуск написал бы всем,
 * чья посылка лежит в пункте давно, — а им уже напоминает владелец.
 */
export const ARRIVAL_NOTICE_FRESH_MS = 2 * 24 * 60 * 60 * 1000;
const FLOOD_RETRY_MS = 60 * 60 * 1000;

export function buildArrivalNoticeText(order: {
  numberOrder: string;
  /** Номер заказа Ozon: по нему посылку узнают клиент и поддержка Ozon. */
  postingNumber?: string | null;
  pickupPointAddress?: string | null;
  pickupPointSchedule?: string | null;
  /** Телефон, на который оформлена доставка: код виден только в его аккаунте. */
  recipientPhone?: string | null;
}): string {
  const posting = order.postingNumber?.trim();
  // Номер CRM клиенту в пункте Ozon ни о чём не говорит — называем номер
  // заказа Ozon. В обратных кавычках: greeter шлёт с разметкой Telegram,
  // номер становится моноширинным и копируется одним нажатием.
  const lines = posting
    ? [
        '📦 Ваш заказ прибыл в пункт выдачи Ozon — можно забирать!',
        '',
        `🔢 Номер заказа Ozon: \`${posting}\``,
      ]
    : [
        `📦 Ваш заказ ${order.numberOrder} прибыл в пункт выдачи Ozon — можно забирать!`,
      ];
  const address = order.pickupPointAddress?.trim();
  if (address) lines.push('', `📍 ${address}`);
  const schedule = order.pickupPointSchedule?.trim();
  if (schedule) lines.push(`🕘 ${schedule}`);
  // Раньше обещали выдачу по номеру заказа или телефону — в пунктах Ozon так
  // не выдают, и клиентам отказывали (20261210-080). Нужен код из приложения,
  // а он есть только в аккаунте с телефоном получателя.
  const phone = order.recipientPhone
    ? normalizePhone(order.recipientPhone)
    : null;
  lines.push(
    '',
    `📱 Для получения покажите код из приложения Ozon. Войдите в него по номеру телефона${phone ? ` ${formatPhoneForDisplay(phone)}` : ''}, на который оформлена доставка.`,
    'По номеру заказа или телефона пункт посылку не выдаст. Если кода в приложении нет, напишите нам — поможем.',
  );
  return lines.join('\n');
}

@Injectable()
export class ArrivalNoticeService {
  private readonly logger = new Logger(ArrivalNoticeService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly telegram: TelegramService,
  ) {}

  async pending(limit: number): Promise<PendingArrivalNotice[]> {
    const now = Date.now();
    const rows = await this.prisma.ozonShipment.findMany({
      where: {
        status: 'AT_PICKUP_POINT',
        arrivedAt: { gte: new Date(now - ARRIVAL_NOTICE_FRESH_MS) },
        OR: [
          { arrivalNoticeStatus: null },
          {
            arrivalNoticeStatus: 'flood',
            arrivalNoticeAt: { lte: new Date(now - FLOOD_RETRY_MS) },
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
      orderBy: { arrivedAt: 'asc' },
      take: 50,
      select: {
        orderId: true,
        postingNumber: true,
        order: {
          select: {
            numberOrder: true,
            clientTelegram: true,
            communicationPlatform: true,
            urlCommunication: true,
            pickupPointAddress: true,
            pickupPointSchedule: true,
            recipientPhone: true,
          },
        },
      },
    });

    const items: PendingArrivalNotice[] = [];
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
        text: buildArrivalNoticeText({
          ...row.order,
          postingNumber: row.postingNumber,
        }),
      });
    }
    return items;
  }

  /**
   * Итог попытки. Удача — тихо (владельцу не нужно сообщение о каждом
   * прибытии). Отказ — владельцу: клиент не узнал, что посылка ждёт.
   */
  async mark(orderId: string, status: GreetingStatus): Promise<void> {
    const shipment = await this.prisma.ozonShipment.update({
      where: { orderId },
      data: { arrivalNoticeStatus: status, arrivalNoticeAt: new Date() },
      select: { order: { select: { numberOrder: true } } },
    });
    const number = shipment.order.numberOrder;
    if (status === 'sent') {
      this.logger.log(
        `Заказ ${number}: клиенту написали, что посылка в пункте`,
      );
      return;
    }
    this.logger.warn(
      `Заказ ${number}: сообщение «посылка в пункте» не ушло (${status})`,
    );
    if (status === 'flood') return; // повторим сами через час
    await this.telegram.sendToOwner(
      `📦 Заказ ${number}: посылка в пункте Ozon, но написать клиенту в Telegram не вышло (${status}). Сообщите ему сами.`,
    );
  }
}
