import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { EnumCommunication, EnumStatus } from 'src/generated/prisma/enums';
import type { Prisma } from 'src/generated/prisma/client';
import { PrismaService } from 'src/prisma/prisma.service';
import { ClientMessageService } from 'src/client-message/client-message.service';
import {
  ClientGreetingService,
  SITE_LEAD_PREFIX,
} from './client-greeting.service';
import { clientNameFromNote } from './client-greeting';
import {
  isFreshForAutoReview,
  isReviewReminderEligible,
  REVIEW_REMINDER_CATEGORIES,
} from './review-reminder-rules';
import { buildReviewRequestText } from './review-reminder.service';
import { skipAlreadyAsked } from './client-identity';
import { ReviewAudienceService } from './review-audience.service';
import {
  isMaxLink,
  maxChatUrl,
  maxLinkNoteLine,
  type MaxMarkStatus,
  type MaxMessageKind,
} from './max-chat';

/**
 * Очередь сообщений клиентам MAX (05.12.2026, решение владельца).
 *
 * В Telegram клиентам пишет живой аккаунт из фона. В MAX так нельзя: бота
 * для личных чатов нет, API-клиента пока нет. Пишет владелец — точнее,
 * ассистент в его веб-версии web.max.ru, по его команде и после его «да»
 * на весь список. CRM здесь делает то же, что для воркера Telegram:
 * отдаёт, кому и что написать, и запоминает итог, чтобы второй раз
 * тому же человеку не писать.
 *
 * Три повода — те же, что у Telegram:
 * - GREETING: свежая заявка с сайта, ещё не здоровались;
 * - READY: заказ стал «Готов»;
 * - REVIEW: пора просить отзыв (правила общие, review-reminder-rules).
 */

/**
 * Насколько старую заявку ещё приветствовать. Шире, чем у Telegram
 * (12 часов): очередь MAX разбирают, когда владелец сел за компьютер,
 * а не каждую минуту.
 */
export const MAX_GREETING_MAX_AGE_MS = 48 * 60 * 60 * 1000;

/**
 * «Готов» сообщаем только недавно готовым. Без этого первый же разбор
 * написал бы всем, кто давно лежит в «Готов», — им уже писали руками.
 */
export const MAX_READY_FRESH_MS = 3 * 24 * 60 * 60 * 1000;

export interface PendingMaxMessage {
  kind: MaxMessageKind;
  id: string;
  numberOrder: string;
  /** Имя из заявки — по нему искать чат, если по номеру не нашёлся. */
  name: string | null;
  /** Чат web.max.ru/<id>. null — чат ещё не найден: искать по номеру. */
  chatUrl: string | null;
  text: string;
}

@Injectable()
export class ClientMaxService {
  private readonly logger = new Logger(ClientMaxService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly greeting: ClientGreetingService,
    private readonly messages: ClientMessageService,
    private readonly audience: ReviewAudienceService,
  ) {}

  /** Всё, что сейчас ждёт отправки в MAX, по порядку поводов. */
  async pending(now = new Date()): Promise<PendingMaxMessage[]> {
    return [
      ...(await this.pendingGreetings(now)),
      ...(await this.pendingReady(now)),
      ...(await this.pendingReviews(now)),
    ];
  }

  private async pendingGreetings(now: Date): Promise<PendingMaxMessage[]> {
    const rows = await this.prisma.orderPhoto.findMany({
      where: {
        communicationPlatform: EnumCommunication.MAX,
        externalRequestId: { startsWith: SITE_LEAD_PREFIX },
        clientGreetedAt: null,
        createdAt: { gte: new Date(now.getTime() - MAX_GREETING_MAX_AGE_MS) },
        // Только пока это заявка. Взятый в работу заказ значит, что с
        // человеком уже говорили: «здравствуйте, получили заявку» там лишнее
        // (05.12.2026 очередь предложила его готовому и оплаченному 035).
        status: EnumStatus.LEAD,
      },
      orderBy: { createdAt: 'asc' },
      take: 50,
      select: {
        id: true,
        numberOrder: true,
        note: true,
        urlCommunication: true,
      },
    });
    const items: PendingMaxMessage[] = [];
    for (const row of rows) {
      const text = await this.greeting.textFor(row.id);
      if (!text) continue;
      items.push(this.item('GREETING', row, text));
    }
    return items;
  }

  private async pendingReady(now: Date): Promise<PendingMaxMessage[]> {
    const rows = await this.prisma.orderPhoto.findMany({
      where: {
        communicationPlatform: EnumCommunication.MAX,
        status: EnumStatus.READY,
        clientReadyNotifiedAt: null,
        statusChangedAt: { gte: new Date(now.getTime() - MAX_READY_FRESH_MS) },
      },
      orderBy: { statusChangedAt: 'asc' },
      take: 50,
      select: {
        id: true,
        numberOrder: true,
        note: true,
        urlCommunication: true,
      },
    });
    const items: PendingMaxMessage[] = [];
    for (const row of rows) {
      const text = await this.messages.textFor(row.id, 'READY');
      if (!text) continue;
      items.push(this.item('READY', row, text));
    }
    return items;
  }

  private async pendingReviews(now: Date): Promise<PendingMaxMessage[]> {
    const rows = await this.prisma.orderPhoto.findMany({
      where: {
        communicationPlatform: EnumCommunication.MAX,
        productCategory: { in: REVIEW_REMINDER_CATEGORIES },
        clientReviewLeft: false,
        reviewRequestSentAt: null,
        // «skip» — владелец просил не спрашивать; «sent» — уже спросили.
        OR: [
          { reviewRequestStatus: null },
          { reviewRequestStatus: { notIn: ['skip', 'sent', 'not_found'] } },
        ],
      },
      orderBy: { sentAt: 'asc' },
      take: 200,
      select: {
        id: true,
        numberOrder: true,
        note: true,
        urlCommunication: true,
        communicationPlatform: true,
        clientTelegram: true,
        recipientPhone: true,
        productCategory: true,
        status: true,
        deliveryMethod: true,
        sourceOrder: true,
        sentAt: true,
        clientReviewLeft: true,
        isMarketplacePrint: true,
        marketplaceDeliveredAt: true,
        pickedUpAt: true,
        ozonShipment: { select: { status: true } },
      },
    });

    // Кого уже просили по прошлому заказу — тому снова не пишем.
    const asked = await this.audience.askedIdentities();
    const items: PendingMaxMessage[] = [];
    for (const order of skipAlreadyAsked(rows, asked)) {
      const deliveryMethod = order.deliveryMethod;
      const eligible = isReviewReminderEligible(
        {
          ...order,
          deliveryMethod,
          // Напоминание владельцу могло уже уйти: оно не значит, что
          // клиенту написали. Решает только reviewRequestSentAt.
          reviewReminderNotifiedAt: null,
        },
        now,
      );
      if (!eligible) continue;
      // Давно пора — значит, разбор MAX давно не запускали: такую просьбу
      // уже напомнили владельцу, писать «как вам фото» через неделю поздно.
      if (!isFreshForAutoReview({ ...order, deliveryMethod }, now)) continue;
      const text = buildReviewRequestText(
        order.productCategory,
        order.sourceOrder,
        // Ссылка на чат MAX — не страница заказа на площадке.
        isMaxLink(order.urlCommunication) ? null : order.urlCommunication,
      );
      items.push(this.item('REVIEW', order, text));
    }
    return items;
  }

  private item(
    kind: MaxMessageKind,
    row: {
      id: string;
      numberOrder: string;
      note: string | null;
      urlCommunication: string | null;
    },
    text: string,
  ): PendingMaxMessage {
    return {
      kind,
      id: row.id,
      numberOrder: row.numberOrder,
      name: clientNameFromNote(row.note),
      chatUrl: maxChatUrl(row.urlCommunication),
      text,
    };
  }

  /**
   * Итог по сообщению и, если чат нашёлся только сейчас, его адрес.
   *
   * Адрес записывается в заказ в любом случае: найденный чат пригодится
   * и для следующих сообщений, и для привязки рекламы.
   */
  async mark(
    id: string,
    kind: MaxMessageKind,
    status: MaxMarkStatus,
    chatUrl?: string | null,
    now = new Date(),
  ): Promise<{ numberOrder: string; linked: boolean }> {
    const order = await this.prisma.orderPhoto.findUnique({
      where: { id },
      select: {
        numberOrder: true,
        communicationPlatform: true,
        urlCommunication: true,
        note: true,
        reviewReminderNotifiedAt: true,
      },
    });
    if (!order) throw new NotFoundException('Заказ не найден.');
    if (order.communicationPlatform !== EnumCommunication.MAX) {
      throw new BadRequestException(
        `Заказ ${order.numberOrder}: связь не через MAX.`,
      );
    }

    const link = chatUrl ? maxChatUrl(chatUrl) : null;
    if (chatUrl && !link) {
      throw new BadRequestException(
        'Адрес чата должен быть вида https://web.max.ru/<число>.',
      );
    }
    const linked = Boolean(link && link !== order.urlCommunication);
    const sent = status === 'sent';

    const data: Prisma.OrderPhotoUpdateInput = {};
    if (linked && link) {
      data.urlCommunication = link;
      data.note = [
        order.note?.trimEnd(),
        maxLinkNoteLine(order.urlCommunication, now),
      ]
        .filter(Boolean)
        .join('\n');
    }
    if (kind === 'GREETING') {
      data.clientGreetedAt = now;
      data.clientGreetStatus = status;
    } else if (kind === 'READY') {
      data.clientReadyNotifiedAt = now;
      data.clientReadyStatus = status;
    } else {
      data.reviewRequestStatus = status;
      if (sent) {
        data.reviewRequestSentAt = now;
        data.reviewRequestSentBy = 'max';
        // Владельцу напоминать больше не о чем — клиенту уже написали.
        data.reviewReminderNotifiedAt = order.reviewReminderNotifiedAt ?? now;
      }
    }
    await this.prisma.orderPhoto.update({ where: { id }, data });

    this.logger.log(
      `Заказ ${order.numberOrder}: MAX ${kind} → ${status}${linked ? ', чат привязан' : ''}`,
    );
    return { numberOrder: order.numberOrder, linked };
  }
}
