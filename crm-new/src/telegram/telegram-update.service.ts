import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { EnumProductCategory, EnumStatus } from 'src/generated/prisma/enums';
import { PrismaService } from 'src/prisma/prisma.service';
import { TelegramService } from './telegram.service';
import { TelegramStickerLinkService } from './telegram-sticker-link.service';
import { CHANNEL_POST_CB, ChannelPostService } from './channel-post.service';
import { buildPartnerCaption, buildPartnerButtons } from 'src/order-photo/partner-telegram-format';
import { calcGulianPayout } from 'src/gulian/gulian-payout';
import { toGulianStatus } from 'src/gulian/gulian-status';

export type TelegramCallback = {
  id: string;
  data?: string;
  // from нужен кнопке «Отправил клиенту»: в CRM пишем, кто именно отметил.
  from?: { id: number; username?: string; first_name?: string };
  message?: { message_id: number; chat: { id: number; title?: string } };
};

/** Обычное сообщение боту: команда /id или ответ на вопрос бота. */
export type TelegramMessage = {
  message_id: number;
  text?: string;
  chat: { id: number; type: string; title?: string };
  from?: TelegramUser;
  message_thread_id?: number;
  reply_to_message?: { message_id: number };
  caption?: string;
  photo?: unknown[];
  document?: { mime_type?: string };
  /** Одинаковый у всех снимков одного альбома. */
  media_group_id?: string;
  /** Беседа стала супергруппой: у неё теперь другой номер. */
  migrate_to_chat_id?: number;
};

export type TelegramUser = {
  id: number;
  username?: string;
  first_name?: string;
};

/** Бота добавили в беседу или убрали из неё. */
export type TelegramMembership = {
  chat: { id: number; type: string; title?: string };
  from: TelegramUser;
  old_chat_member: { status: string };
  new_chat_member: { status: string };
};

export type TgUpdate = {
  callback_query?: TelegramCallback;
  message?: TelegramMessage;
  my_chat_member?: TelegramMembership;
};

/** true — событие его, дальше не передавать. */
export type TelegramUpdateHandler = (update: TgUpdate) => Promise<boolean>;

// v1:orderId:action
const CB_PREFIX = 'tshirt:';

const ACTION_STATUS: Record<string, EnumStatus> = {
  work: EnumStatus.IN_PROGRESS,
  not_ready: EnumStatus.IN_PROGRESS,
  printed: EnumStatus.PRINTED,
  ready: EnumStatus.READY,
  problem: EnumStatus.IN_PROGRESS, // PROBLEM status handled separately
};

const STATUS_TOAST: Partial<Record<string, string>> = {
  work: '🔄 В работе',
  printed: '🖨️ Напечатано',
  ready: '✅ Готово',
  not_ready: '❌ Возвращено в работу',
  problem: '⚠️ Проблема — менеджер уведомлён',
};

@Injectable()
export class TelegramUpdateService {
  private readonly logger = new Logger(TelegramUpdateService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly telegram: TelegramService,
    private readonly stickerLinks: TelegramStickerLinkService,
    private readonly channelPosts: ChannelPostService,
  ) {}

  private readonly handlers: TelegramUpdateHandler[] = [];

  /**
   * Разделы, которым нужен заказ (беседа с подрядчиком по холстам), зависят
   * от этого модуля, а не наоборот — поэтому подключаются сами.
   */
  register(handler: TelegramUpdateHandler): void {
    this.handlers.push(handler);
  }

  /**
   * Единая обработка апдейта Telegram. Вызывается и вебхуком, и поллингом —
   * логика кнопок живёт в одном месте.
   */
  async handleUpdate(update: TgUpdate): Promise<void> {
    for (const handler of this.handlers) {
      if (await handler(update)) return;
    }

    if (update.message) {
      await this.handleMessage(update.message);
      return;
    }

    const cb = update.callback_query;
    const data = cb?.data ?? '';
    if (!cb) return;

    // Кнопки под превью поста для канала.
    if (data.startsWith(CHANNEL_POST_CB)) {
      await this.channelPosts.handleCallback(cb);
      return;
    }

    // Кнопка «Отправил клиенту» под напоминанием об отзыве.
    if (data.startsWith('review:')) {
      await this.handleReviewSent(cb, data);
      return;
    }

    if (!data.startsWith(CB_PREFIX)) return;

    const [, orderId, action] = data.split(':');
    if (!orderId || !action) {
      await this.telegram.answerCallbackQuery(cb.id, '⚠️ Неизвестная кнопка');
      return;
    }

    try {
      const order = await this.prisma.orderPhoto.findUnique({
        where: { id: orderId },
        include: { tshirtItems: true },
      });

      if (!order || order.productCategory !== EnumProductCategory.TSHIRT) {
        await this.telegram.answerCallbackQuery(cb.id, '⚠️ Заказ не найден');
        return;
      }
      if (order.status === EnumStatus.CANCELLED) {
        await this.telegram.answerCallbackQuery(cb.id, '🚫 Заказ отменён');
        return;
      }

      let newStatus: EnumStatus | null = ACTION_STATUS[action] ?? null;

      // Special: problem button sets status string 'PROBLEM'
      const isProblem = action === 'problem';
      if (isProblem) {
        newStatus = EnumStatus.IN_PROGRESS; // fallback until PROBLEM in enum
      }

      if (!newStatus) {
        await this.telegram.answerCallbackQuery(cb.id, '⚠️ Неизвестное действие');
        return;
      }

      // Save to CRM first
      const [, updated] = await this.prisma.$transaction([
        this.prisma.statusHistory.create({
          data: {
            orderId,
            fromStatus: order.status,
            toStatus: isProblem ? 'PROBLEM' : newStatus,
            changedBy: 'telegram-partner',
          },
        }),
        this.prisma.orderPhoto.update({
          where: { id: orderId },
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

      // Create Gulian outbox event
      try {
        const settings = await this.prisma.partnerSettings.findFirst();
        const rate = settings?.partnerRateBasisPoints ?? 3000;
        const payout = calcGulianPayout(updated, rate);
        const prodStatus = isProblem ? 'problem' : toGulianStatus(newStatus, updated.executorSentAt as Date | null);
        await this.prisma.gulianOutbox.create({
          data: {
            id: randomUUID(),
            eventId: randomUUID(),
            aggregateId: orderId,
            externalOrderId: updated.numberOrder,
            sourceRevision: updated.sourceRevision,
            payloadJson: {
              externalOrderId: updated.numberOrder,
              externalInternalId: updated.id,
              sourceRevision: updated.sourceRevision,
              quantity: payout.quantity,
              payoutCalculationMode: payout.mode,
              unitPayoutAmountKopecks: payout.unitPayoutKopecks,
              totalPayoutAmountKopecks: payout.totalPayoutKopecks,
              productionStatus: prodStatus,
              telegramChatId: updated.partnerTgChatId,
              telegramMessageId: updated.partnerTgMessageId != null ? String(updated.partnerTgMessageId) : null,
              sourceUrl: `/orders/${updated.id}`,
              createdAt: updated.createdAt.toISOString(),
              updatedAt: new Date().toISOString(),
            } as any,
            status: 'pending',
            nextAttemptAt: new Date(),
          },
        });
      } catch (gulianErr) {
        this.logger.warn(`Gulian enqueue failed for ${orderId}: ${gulianErr}`);
      }

      // Update Telegram message
      const msgId = cb.message?.message_id;
      const chatId = cb.message?.chat?.id;
      if (msgId && chatId) {
        try {
          const settings = await this.prisma.partnerSettings.findFirst();
          const rate = settings?.partnerRateBasisPoints ?? 3000;
          const stickerUrl = this.stickerLinks.buildStickerUrl(orderId);
          const caption = buildPartnerCaption(
            {
              ...updated,
              status: isProblem ? ('PROBLEM' as any) : newStatus,
            },
            rate,
          );
          const buttons = buildPartnerButtons(orderId, stickerUrl);
          await this.telegram.editMessageCaption(String(chatId), msgId, caption, buttons);
        } catch (editErr) {
          this.logger.warn(`editMessageCaption failed: ${editErr}`);
        }
      }

      await this.telegram.answerCallbackQuery(cb.id, STATUS_TOAST[action] ?? '✅ Статус обновлён');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error(`Webhook callback failed: ${msg}`);
      await this.telegram.answerCallbackQuery(cb.id, '❌ Ошибка — не удалось обновить');
    }

    return;
  }

  /**
   * Оператор нажал «Отправил клиенту» под напоминанием об отзыве: ставим отметку
   * «запрос отзыва отправлен» (дата + кто) и меняем кнопку на «✅ Отправлено».
   */
  /**
   * Команда /id: бот отвечает, куда он сейчас пишет.
   *
   * Личку Telegram знает только по числовому идентификатору — по @нику бот
   * писать не умеет вовсе. Чтобы настроить уведомления о заявках с сайта,
   * владельцу нужно узнать свой идентификатор, а в группе с темами —
   * ещё и номер темы, чтобы задачи шли в неё, а не в общий поток.
   *
   * Поэтому бот отвечает тем и другим прямо в том месте, где его спросили.
   */
  private async handleMessage(message: TelegramMessage): Promise<void> {
    const text = (message.text ?? '').trim().toLowerCase();
    if (!text.startsWith('/id') && !text.startsWith('/start')) return;

    const lines = [`Чат: <code>${message.chat.id}</code>`];
    if (message.message_thread_id != null) {
      lines.push(`Тема: <code>${message.message_thread_id}</code>`);
    }
    lines.push(
      '',
      'Эти числа ставятся в настройки бота: по ним он знает, куда писать.',
    );

    await this.telegram.sendMessage(
      String(message.chat.id),
      lines.join('\n'),
      message.message_thread_id != null
        ? String(message.message_thread_id)
        : undefined,
    );
  }

  private async handleReviewSent(
    callback: TelegramCallback,
    data: string,
  ): Promise<void> {
    const [, orderId, action] = data.split(':');
    // review:noop (кнопка уже в состоянии «отправлено») или что-то иное.
    if (action !== 'sent' || !orderId) {
      await this.telegram.answerCallbackQuery(callback.id, 'Уже отмечено ✅');
      return;
    }

    const who = callback.from?.username
      ? `@${callback.from.username}`
      : (callback.from?.first_name ?? 'сотрудник');

    try {
      const order = await this.prisma.orderPhoto.findUnique({
        where: { id: orderId },
        select: { id: true, clientReviewLeft: true, reviewRequestSentAt: true },
      });
      if (!order) {
        await this.telegram.answerCallbackQuery(callback.id, 'Заказ не найден');
        return;
      }

      // Одно нажатие закрывает вопрос: заказ переходит в «Отзыв оставлен»,
      // руками в CRM больше ничего менять не нужно. Отдельно сохраняем, кто и
      // когда нажал — по этой паре видно историю, если понадобится разобраться.
      // Идемпотентно: повторные нажатия ничего не переписывают.
      if (!order.clientReviewLeft) {
        await this.prisma.orderPhoto.update({
          where: { id: orderId },
          data: {
            clientReviewLeft: true,
            reviewRequestSentAt: order.reviewRequestSentAt ?? new Date(),
            reviewRequestSentBy: who,
          },
        });
      }

      // Меняем кнопку на неактивную отметку, чтобы в чате было видно факт.
      if (callback.message) {
        await this.telegram.editMessageReplyMarkup(
          callback.message.chat.id,
          callback.message.message_id,
          {
            inline_keyboard: [
              [
                {
                  text: `✅ Отзыв отмечен — ${who}`,
                  callback_data: 'review:noop',
                },
              ],
            ],
          },
        );
      }

      await this.telegram.answerCallbackQuery(
        callback.id,
        'Готово: отзыв отмечен как оставленный',
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`Review callback failed: ${message}`);
      await this.telegram.answerCallbackQuery(
        callback.id,
        'Не удалось обновить CRM',
      );
    }
  }
}
