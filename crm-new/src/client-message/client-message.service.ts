import { Injectable } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import {
  buildClientMessage,
  type ClientMessageKind,
  type ClientMessageOrder,
} from './client-message';
import { askedByMessage } from 'src/order-photo/prepayment';
import { buildUrgentDeliveryAsk } from './urgent-delivery-ask';

/**
 * Текст сообщения клиенту по заказу из базы.
 *
 * Одна точка сборки на два способа отправки: менеджер копирует текст
 * из карточки, а счёт после ответа «да» уходит сам — и это должен быть
 * один и тот же текст. Пока сборка жила в браузере, автоматическая
 * отправка была невозможна в принципе: некому открыть карточку.
 */
@Injectable()
export class ClientMessageService {
  constructor(private readonly prisma: PrismaService) {}

  /** Текст для заказа. null — заказа нет. */
  async textFor(
    orderId: string,
    kind: ClientMessageKind,
  ): Promise<string | null> {
    const order = await this.load(orderId);
    return order ? buildClientMessage(order, kind) : null;
  }

  /**
   * Счёт ушёл клиенту (сам, через MAX или менеджер скопировал текст):
   * запоминаем названную предоплату. Дальше допы меняют только остаток.
   */
  async rememberAsked(orderId: string): Promise<void> {
    const order = await this.prisma.orderPhoto.findUnique({
      where: { id: orderId },
      select: {
        status: true,
        totalOrder: true,
        prepaidAmount: true,
        prepayAsked: true,
        prepayAskedAt: true,
        invoiceSentAt: true,
        isMarketplacePrint: true,
      },
    });
    const data = order ? askedByMessage(order, new Date()) : null;
    if (!data) return;
    await this.prisma.orderPhoto.update({ where: { id: orderId }, data });
  }

  /** Вопрос срочному клиенту, как он заберёт заказ. null — заказа нет. */
  async urgentDeliveryAsk(orderId: string): Promise<string | null> {
    const order = await this.load(orderId);
    if (!order) return null;
    const settings = await this.prisma.partnerSettings.findUnique({
      where: { id: 'default' },
      select: { deliveryPriceOzonPvz: true },
    });
    return buildUrgentDeliveryAsk(order, settings?.deliveryPriceOzonPvz ?? 300);
  }

  /**
   * Заказ в том виде, в каком его читает сборка текста.
   *
   * Выбираем ровно нужные поля: так видно, от чего зависит сообщение
   * клиенту, и лишние колонки не попадают туда, где им не место.
   */
  async load(orderId: string): Promise<ClientMessageOrder | null> {
    const order = await this.prisma.orderPhoto.findUnique({
      where: { id: orderId },
      select: {
        numberOrder: true,
        marketplaceOrderNumber: true,
        communicationPlatform: true,
        productCategory: true,
        status: true,
        deliveryMethod: true,
        pickupPointId: true,
        pickupPointNumber: true,
        pickupPointAddress: true,
        recipientName: true,
        ozonShipment: { select: { postingNumber: true, status: true } },
        recipientPhone: true,
        note: true,
        deliveryCost: true,
        deliveryMkadKm: true,
        discountAmount: true,
        designDevelopmentCost: true,
        urgencyFee: true,
        totalOrder: true,
        prepaidAmount: true,
        prepayAsked: true,
        prepayAskedAt: true,
        invoiceSentAt: true,
        contractorCollect: true,
        isUrgent: true,
        isFreePrice: true,
        createdAt: true,
        executor: { select: { username: true } },
        items: {
          select: {
            formatPaper: true,
            typePaper: true,
            quantity: true,
            price: true,
            pricePosition: true,
            isFreePrice: true,
          },
        },
        tshirtItems: {
          select: {
            color: true,
            size: true,
            quantity: true,
            pricePosition: true,
            designNote: true,
          },
        },
        canvasItems: {
          select: {
            formatCanvas: true,
            quantity: true,
            pricePosition: true,
          },
        },
      },
    });
    return order;
  }
}
