import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from 'src/prisma/prisma.service';
import { TelegramService } from './telegram.service';

/**
 * Посты в Telegram-канал «Распечатки» с одобрением владельца (03.12.2026).
 *
 * Канал t.me/raspechatka_print создан аккаунтом photo_avito — тем же, что
 * пишет клиентам (greeter). Путь поста:
 *
 *   DRAFT — черновик (готовит Claude, кладёт в базу);
 *   PREVIEW_SENT — превью ушло владельцу в бот с кнопками;
 *   APPROVED — владелец нажал «Опубликовать»; greeter забирает и публикует;
 *   POSTED — опубликован (есть id сообщения в канале);
 *   REJECTED — владелец нажал «Отклонить»; FAILED — публикация не удалась.
 *
 * Отдельного таймера нет: превью рассылаются, когда greeter спрашивает
 * очередь (раз в цикл), — так весь путь живёт на одном «пульсе».
 */

export const CHANNEL_POST_CB = 'chpost:';

export interface PendingChannelPost {
  id: string;
  text: string;
  imageUrls: string[];
}

export function previewText(post: { text: string; imageUrls: string[] }): string {
  const pics = post.imageUrls.length
    ? `\n\n🖼 Картинки (${post.imageUrls.length}):\n${post.imageUrls.map((u) => `• ${u}`).join('\n')}`
    : '';
  return `📝 <b>Пост для канала — опубликовать?</b>\n\n${post.text}${pics}`;
}

@Injectable()
export class ChannelPostService {
  private readonly logger = new Logger(ChannelPostService.name);
  private readonly ownerChatId: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly telegram: TelegramService,
    config: ConfigService,
  ) {
    this.ownerChatId = config.get<string>('TELEGRAM_OWNER_CHAT_ID') ?? '';
  }

  /** Разослать владельцу превью новых черновиков. */
  async sendPreviews(): Promise<void> {
    if (!this.ownerChatId) return;
    const drafts = await this.prisma.channelPost.findMany({
      where: { status: 'DRAFT' },
      orderBy: { createdAt: 'asc' },
      take: 5,
    });
    for (const post of drafts) {
      const ok = await this.telegram.sendMessage(
        this.ownerChatId,
        previewText(post),
        undefined,
        {
          inline_keyboard: [
            [
              { text: '✅ Опубликовать', callback_data: `${CHANNEL_POST_CB}${post.id}:ok` },
              { text: '❌ Отклонить', callback_data: `${CHANNEL_POST_CB}${post.id}:no` },
            ],
          ],
        },
      );
      if (ok) {
        await this.prisma.channelPost.update({
          where: { id: post.id },
          data: { status: 'PREVIEW_SENT', previewSentAt: new Date() },
        });
      }
    }
  }

  /** Очередь для greeter: превью — разослать, одобренные — отдать на публикацию. */
  async pending(limit: number): Promise<PendingChannelPost[]> {
    try {
      await this.sendPreviews();
    } catch (error) {
      this.logger.warn(`Превью постов не разослать: ${String(error)}`);
    }
    const rows = await this.prisma.channelPost.findMany({
      where: { status: 'APPROVED' },
      orderBy: { approvedAt: 'asc' },
      take: Math.max(1, Math.min(limit, 5)),
      select: { id: true, text: true, imageUrls: true },
    });
    return rows;
  }

  async mark(id: string, status: 'posted' | 'failed', messageId?: number, error?: string): Promise<void> {
    await this.prisma.channelPost.update({
      where: { id },
      data:
        status === 'posted'
          ? { status: 'POSTED', postedAt: new Date(), channelMessageId: messageId ?? null, error: null }
          : { status: 'FAILED', error: (error ?? '').slice(0, 500) },
    });
    if (status === 'failed') {
      await this.telegram.sendToOwner(`⚠️ Пост в канал не опубликован: ${error ?? 'ошибка'}`);
    }
  }

  /**
   * Кнопка под превью. Нажимать может только владелец: превью приходит
   * ему в личку, но проверяем ещё и того, кто нажал, — кнопку могли
   * переслать.
   */
  async handleCallback(cb: {
    id: string;
    data?: string;
    from?: { id: number };
    message?: { message_id: number; chat: { id: number } };
  }): Promise<void> {
    const [, id, action] = (cb.data ?? '').split(':');
    if (!id || (action !== 'ok' && action !== 'no')) {
      await this.telegram.answerCallbackQuery(cb.id, '⚠️ Неизвестная кнопка');
      return;
    }
    if (this.ownerChatId && String(cb.from?.id ?? '') !== this.ownerChatId) {
      await this.telegram.answerCallbackQuery(cb.id, 'Публиковать может только владелец');
      return;
    }
    const post = await this.prisma.channelPost.findUnique({ where: { id } });
    if (!post) {
      await this.telegram.answerCallbackQuery(cb.id, 'Пост не найден');
      return;
    }
    if (post.status !== 'PREVIEW_SENT' && post.status !== 'DRAFT') {
      await this.telegram.answerCallbackQuery(cb.id, 'Уже решено');
      return;
    }
    const approve = action === 'ok';
    await this.prisma.channelPost.update({
      where: { id },
      data: approve ? { status: 'APPROVED', approvedAt: new Date() } : { status: 'REJECTED' },
    });
    await this.telegram.answerCallbackQuery(
      cb.id,
      approve ? '✅ Опубликую в канале в ближайшую минуту' : 'Отклонено',
    );
    if (cb.message) {
      await this.telegram.editMessageReplyMarkup(cb.message.chat.id, cb.message.message_id, {
        inline_keyboard: [
          [
            {
              text: approve ? '✅ Одобрено — публикуется' : '❌ Отклонено',
              callback_data: `${CHANNEL_POST_CB}${id}:done`,
            },
          ],
        ],
      });
    }
  }
}
