import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { EnumStatus } from 'src/generated/prisma/enums';
import type { Prisma } from 'src/generated/prisma/client';
import { PrismaService } from 'src/prisma/prisma.service';
import { calcGulianPayout } from 'src/gulian/gulian-payout';
import { toGulianStatus } from 'src/gulian/gulian-status';
import {
  buildPartnerButtons,
  buildPartnerCaption,
} from 'src/order-photo/partner-telegram-format';
import { TelegramService } from './telegram.service';
import { TelegramStickerLinkService } from './telegram-sticker-link.service';

/** Что исполнитель может сделать с заявкой: кнопкой в Telegram или из портала. */
export type PartnerAction =
  'work' | 'printed' | 'ready' | 'not_ready' | 'problem';

const ACTION_STATUS: Record<PartnerAction, EnumStatus> = {
  work: EnumStatus.IN_PROGRESS,
  not_ready: EnumStatus.IN_PROGRESS,
  printed: EnumStatus.PRINTED,
  ready: EnumStatus.READY,
  // Отдельного статуса у заказа нет: в истории останется PROBLEM.
  problem: EnumStatus.IN_PROGRESS,
};

/** Статус, в который переведёт действие. null — такого действия нет. */
export function partnerActionStatus(action: string): EnumStatus | null {
  return Object.hasOwn(ACTION_STATUS, action)
    ? ACTION_STATUS[action as PartnerAction]
    : null;
}

/** Сообщение с заявкой, под которым обновить подпись и кнопки. */
export interface PartnerMessage {
  chatId: string;
  messageId: number;
}

/**
 * Статус заявки, который ставит исполнитель.
 *
 * Одно место для кнопок под заявкой в Telegram и для портала исполнителя:
 * заказ, история, его CRM и подпись в теме меняются одинаково, откуда бы
 * ни пришло нажатие.
 */
@Injectable()
export class PartnerActionService {
  private readonly logger = new Logger(PartnerActionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly telegram: TelegramService,
    private readonly stickerLinks: TelegramStickerLinkService,
  ) {}

  /** Можно ли менять заказ, решает вызывающий: у кнопок и портала правила свои. */
  async apply(
    order: { id: string; status: EnumStatus },
    action: PartnerAction,
    changedBy: string,
    message: PartnerMessage | null,
  ): Promise<EnumStatus> {
    const isProblem = action === 'problem';
    const newStatus = ACTION_STATUS[action];

    const [, updated] = await this.prisma.$transaction([
      this.prisma.statusHistory.create({
        data: {
          orderId: order.id,
          fromStatus: order.status,
          toStatus: isProblem ? EnumStatus.PROBLEM : newStatus,
          changedBy,
        },
      }),
      this.prisma.orderPhoto.update({
        where: { id: order.id },
        data: {
          status: newStatus,
          statusChangedAt: new Date(),
          sourceRevision: { increment: 1 },
        },
        // items тоже: свободные позиции — такая же работа исполнителя,
        // и без них выплата по заказу без футболок считалась бы нулевой.
        include: { tshirtItems: true, items: true },
      }),
    ]);

    // Ставка нужна и выплате, и подписи.
    const settings = await this.prisma.partnerSettings
      .findFirst()
      .catch(() => null);
    const rate = settings?.partnerRateBasisPoints ?? 3000;

    try {
      const payout = calcGulianPayout(updated, rate);
      const payload = {
        externalOrderId: updated.numberOrder,
        externalInternalId: updated.id,
        sourceRevision: updated.sourceRevision,
        quantity: payout.quantity,
        payoutCalculationMode: payout.mode,
        unitPayoutAmountKopecks: payout.unitPayoutKopecks,
        totalPayoutAmountKopecks: payout.totalPayoutKopecks,
        productionStatus: isProblem
          ? 'problem'
          : toGulianStatus(newStatus, updated.executorSentAt),
        telegramChatId: updated.partnerTgChatId,
        telegramMessageId:
          updated.partnerTgMessageId != null
            ? String(updated.partnerTgMessageId)
            : null,
        sourceUrl: `/orders/${updated.id}`,
        createdAt: updated.createdAt.toISOString(),
        updatedAt: new Date().toISOString(),
      } satisfies Prisma.InputJsonObject;
      await this.prisma.gulianOutbox.create({
        data: {
          id: randomUUID(),
          eventId: randomUUID(),
          aggregateId: order.id,
          externalOrderId: updated.numberOrder,
          sourceRevision: updated.sourceRevision,
          payloadJson: payload,
          status: 'pending',
          nextAttemptAt: new Date(),
        },
      });
    } catch (err) {
      this.logger.warn(`Gulian enqueue failed for ${order.id}: ${err}`);
    }

    // Статус уже сохранён: не обновилась подпись — это не повод его терять.
    if (message) {
      try {
        await this.telegram.editMessageCaption(
          message.chatId,
          message.messageId,
          buildPartnerCaption(
            { ...updated, status: isProblem ? EnumStatus.PROBLEM : newStatus },
            rate,
          ),
          buildPartnerButtons(
            order.id,
            this.stickerLinks.buildStickerUrl(order.id),
          ),
        );
      } catch (err) {
        this.logger.warn(`editMessageCaption failed: ${err}`);
      }
    }

    return newStatus;
  }
}
