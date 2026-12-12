import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { samePersonOrders } from './client-identity';
import { splitClientHistory } from './client-history-split';

/** Прошлый заказ того же клиента — для плашки в карточке заказа. */
export interface ClientHistoryOrder {
  id: string;
  numberOrder: string;
  createdAt: Date;
  status: string;
  sourceOrder: string;
  productCategory: string;
  totalOrder: number;
  reviewLeft: boolean;
  reviewAskedAt: Date | null;
}

export interface ClientHistory {
  /**
   * Прошлые заказы этого человека (с прошлых дней), новые сверху. Только
   * они значат «клиент уже заказывал» — см. client-history-split.ts.
   */
  orders: ClientHistoryOrder[];
  /** Другие его заказы того же дня и более поздние — «рядом», не история. */
  nearby: ClientHistoryOrder[];
  /** Отзыв уже оставлял — по какому заказу. */
  reviewLeftOn: string | null;
  /** Про отзыв уже просили — по какому заказу и когда. */
  reviewAskedOn: { numberOrder: string; at: Date } | null;
}

/**
 * Заказывал ли клиент раньше (29.11.2026, просьба владельца).
 *
 * Карточки клиента у заказа нет, поэтому человек узнаётся по приметам —
 * ник, телефон, MAX, Авито, почта (client-identity.ts, то же правило, что
 * решает, просить ли отзыв). Менеджер видит прямо в заказе: это постоянный
 * клиент, отзыв он уже оставлял — просить снова не нужно.
 */
@Injectable()
export class ClientHistoryService {
  constructor(private readonly prisma: PrismaService) {}

  async forOrder(orderId: string): Promise<ClientHistory> {
    const exists = await this.prisma.orderPhoto.findUnique({
      where: { id: orderId },
      select: { id: true, createdAt: true },
    });
    if (!exists) throw new NotFoundException('Заказ не найден');

    const all = await this.prisma.orderPhoto.findMany({
      select: {
        id: true,
        numberOrder: true,
        createdAt: true,
        status: true,
        sourceOrder: true,
        productCategory: true,
        totalOrder: true,
        communicationPlatform: true,
        urlCommunication: true,
        clientTelegram: true,
        note: true,
        recipientPhone: true,
        clientReviewLeft: true,
        reviewRequestSentAt: true,
      },
    });
    const same = samePersonOrders(all, orderId).sort(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
    );
    const left = same.find((o) => o.clientReviewLeft);
    const asked = same
      .filter((o) => o.reviewRequestSentAt)
      .sort(
        (a, b) =>
          b.reviewRequestSentAt!.getTime() - a.reviewRequestSentAt!.getTime(),
      )[0];
    const toView = (o: (typeof same)[number]): ClientHistoryOrder => ({
      id: o.id,
      numberOrder: o.numberOrder,
      createdAt: o.createdAt,
      status: o.status,
      sourceOrder: o.sourceOrder,
      productCategory: o.productCategory,
      totalOrder: o.totalOrder ?? 0,
      reviewLeft: o.clientReviewLeft,
      reviewAskedAt: o.reviewRequestSentAt,
    });
    const { earlier, nearby } = splitClientHistory(same, exists.createdAt);
    return {
      orders: earlier.map(toView),
      nearby: nearby.map(toView),
      reviewLeftOn: left?.numberOrder ?? null,
      reviewAskedOn: asked
        ? { numberOrder: asked.numberOrder, at: asked.reviewRequestSentAt! }
        : null,
    };
  }
}
