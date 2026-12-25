import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { TelegramService } from 'src/telegram/telegram.service';
import {
  telegramUsernameFromUrl,
  type GreetingStatus,
} from 'src/order-photo/client-greeting';
import { reviewTelegramContact } from 'src/order-photo/client-review.service';
import { displayOrderNumber } from 'src/order-photo/order-number';
import type { LayoutKind } from './dto/eyes-layout.dto';
import { buildLayoutAsk } from './layout-ask';

/**
 * Кнопка «Запросить данные» у макета: одно нажатие — и клиент получает
 * в Telegram список нужного по порядку. Отправляет greeter с живого
 * аккаунта: бот первым написать не может.
 */

/**
 * Дольше этого просьба не ждёт. Greeter стоял ночь — утром старая просьба
 * не должна внезапно уйти: владелец давно мог написать сам.
 */
export const ASK_FRESH_MS = 60 * 60 * 1000;
/** Telegram попросил подождать: повторяем через полчаса, но не дольше суток. */
const FLOOD_RETRY_MS = 30 * 60 * 1000;
const FLOOD_FRESH_MS = 24 * 60 * 60 * 1000;
/** Greeter забрал просьбу и молчит дольше — итог уже не узнаем. */
const SENDING_MS = 10 * 60 * 1000;

interface AskRow {
  id: string;
  kind: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  sentAt: Date | null;
}

/** Что показать в карточке. unknown — неизвестно, дошло ли. */
export function askStatus(row: AskRow, now = Date.now()): string {
  const age = now - row.createdAt.getTime();
  if (row.status === 'queued' && age > ASK_FRESH_MS) return 'error';
  if (row.status === 'flood' && age > FLOOD_FRESH_MS) return 'error';
  if (row.status === 'sending' && now - row.updatedAt.getTime() > SENDING_MS) {
    return 'unknown';
  }
  return row.status;
}

const WAITING = ['queued', 'sending', 'flood'];

const REASONS: Partial<Record<GreetingStatus, string>> = {
  not_found: 'такого ника в Telegram нет, проверьте его в заказе',
  privacy: 'клиент не принимает сообщения от незнакомых',
  blocked: 'клиент заблокировал наш аккаунт',
};

@Injectable()
export class LayoutAskService {
  private readonly logger = new Logger(LayoutAskService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly telegram: TelegramService,
  ) {}

  /** Для карточки: есть ли Telegram, текст на случай копирования, что ушло. */
  async overview(orderId: string, kind: LayoutKind) {
    const { order, username } = await this.load(orderId);
    const asks = await this.prisma.layoutAsk.findMany({
      where: { orderId, kind },
      orderBy: { createdAt: 'desc' },
      take: 1,
    });
    return {
      telegram: username,
      text: buildLayoutAsk(order, kind, username ? 'telegram' : 'other'),
      last: asks[0] ? this.view(asks[0]) : null,
    };
  }

  async request(orderId: string, kind: LayoutKind) {
    const { order, username } = await this.load(orderId);
    if (!username) {
      throw new BadRequestException('В заказе нет Telegram клиента');
    }
    const last = await this.prisma.layoutAsk.findFirst({
      where: { orderId, kind },
      orderBy: { createdAt: 'desc' },
    });
    // Два нажатия подряд — одно сообщение.
    if (last && WAITING.includes(askStatus(last))) return this.view(last);
    const ask = await this.prisma.layoutAsk.create({
      data: { orderId, kind, username, text: buildLayoutAsk(order, kind) },
    });
    return this.view(ask);
  }

  // ── очередь greeter ────────────────────────────────────────────────

  /**
   * Отдаём и сразу помечаем «отправляется»: потеряйся отметка об итоге,
   * клиент не получит одно и то же сообщение несколько раз.
   */
  async pending(limit: number, now = Date.now()) {
    const rows = await this.prisma.layoutAsk.findMany({
      where: {
        OR: [
          {
            status: 'queued',
            createdAt: { gte: new Date(now - ASK_FRESH_MS) },
          },
          {
            status: 'flood',
            updatedAt: { lte: new Date(now - FLOOD_RETRY_MS) },
            createdAt: { gte: new Date(now - FLOOD_FRESH_MS) },
          },
        ],
      },
      orderBy: { createdAt: 'asc' },
      take: Math.max(1, Math.min(limit, 5)),
      include: { order: { select: { numberOrder: true } } },
    });
    const items: {
      id: string;
      numberOrder: string;
      username: string;
      text: string;
    }[] = [];
    for (const row of rows) {
      const { count } = await this.prisma.layoutAsk.updateMany({
        where: { id: row.id, status: row.status },
        data: { status: 'sending' },
      });
      if (count !== 1) continue;
      items.push({
        id: row.id,
        numberOrder: row.order.numberOrder,
        username: row.username,
        text: row.text,
      });
    }
    return items;
  }

  /** Отказ — владельцу в личку: карточку он мог уже закрыть. */
  async mark(id: string, status: GreetingStatus): Promise<void> {
    const ask = await this.prisma.layoutAsk.update({
      where: { id },
      data: { status, ...(status === 'sent' ? { sentAt: new Date() } : {}) },
      select: { order: { select: { numberOrder: true } } },
    });
    const number = ask.order.numberOrder;
    this.logger.log(`Заказ ${number}: запрос данных для макета — ${status}`);
    if (status === 'sent' || status === 'flood') return;
    try {
      await this.telegram.sendToOwner(
        `⚠️ Заказ ${number}: запрос данных для макета клиенту не ушёл — ${REASONS[status] ?? 'Telegram отказал'}. Напишите ему сами.`,
      );
    } catch (error) {
      this.logger.warn(
        `Не удалось сообщить владельцу: ${(error as Error).message}`,
      );
    }
  }

  private view(row: AskRow) {
    return {
      id: row.id,
      status: askStatus(row),
      at: row.sentAt ?? row.createdAt,
    };
  }

  private async load(orderId: string) {
    const order = await this.prisma.orderPhoto.findUnique({
      where: { id: orderId },
      select: {
        numberOrder: true,
        marketplaceOrderNumber: true,
        clientTelegram: true,
        communicationPlatform: true,
        urlCommunication: true,
        tshirtItems: {
          select: {
            marketplaceArticle: true,
            template: true,
            color: true,
            size: true,
            quantity: true,
          },
        },
      },
    });
    if (!order) throw new NotFoundException('Заказ не найден');
    return {
      order: { number: displayOrderNumber(order), items: order.tshirtItems },
      username: telegramUsernameFromUrl(reviewTelegramContact(order)),
    };
  }
}
