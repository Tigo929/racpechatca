import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from 'src/generated/prisma/client';
import { DtoCreateLead } from 'src/order-photo/dto/create-lead.dto';
import { moscowStamp } from 'src/order-photo/lead-alert';
import { OrderPhotoService } from 'src/order-photo/order-photo.service';
import { PartnerSettingsService } from 'src/partner/partner-settings.service';
import { PrismaService } from 'src/prisma/prisma.service';
import { TelegramService } from 'src/telegram/telegram.service';
import type { DtoYandexCheckout, DtoYandexPlaced } from './dto';
import {
  deliveryOption,
  deliveryStatuses,
  pickupPoint,
  placedLead,
} from './yandex-checkout';

/** Брошенные оформления держим месяц — на случай разбора, потом стираем. */
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
/** Ozon сверяем раз в сутки, считать все пункты на каждую страницу незачем. */
const COUNT_TTL_MS = 10 * 60 * 1000;

/** У пункта без часов работы Яндекс показывать нечего. */
const SHOWN: Prisma.OzonPickupPointWhereInput = {
  isActive: true,
  schedule: { not: null },
};

/**
 * Заказы с кнопки «Купить» в Яндексе.
 *
 * Заказ заводится тем же createLead, что и заявка с сайта: уведомления,
 * номера, защита от повторов и расчёт доставки остаются общими.
 */
@Injectable()
export class YandexCheckoutService {
  private readonly logger = new Logger(YandexCheckoutService.name);
  private shownCount?: { at: number; total: number };

  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrderPhotoService,
    private readonly settings: PartnerSettingsService,
    private readonly telegram: TelegramService,
  ) {}

  /** Покупатель нажал «Оформить»: запоминаем заявку, заказа ещё нет. */
  async open(dto: DtoYandexCheckout): Promise<void> {
    const before = await this.prisma.yandexCheckout.findUnique({
      where: { sessionId: dto.sessionId },
      select: { status: true },
    });
    if (before && before.status !== 'OPEN') {
      throw new ConflictException({
        message: 'Это оформление уже закрыто.',
        cancelled: before.status === 'CANCELLED',
      });
    }

    const lead = await this.withPoint(dto.lead);
    const data = {
      // Через строку: у разобранной заявки половина полей — undefined.
      lead: JSON.parse(JSON.stringify(lead)) as Prisma.InputJsonObject,
      items: dto.items.map(({ id, quantity }) => ({ id, quantity })),
    };
    await this.prisma.yandexCheckout.upsert({
      where: { sessionId: dto.sessionId },
      create: { sessionId: dto.sessionId, ...data },
      update: data,
    });
    await this.prisma.yandexCheckout.deleteMany({
      where: {
        status: { not: 'PLACED' },
        placedAt: null,
        createdAt: { lt: new Date(Date.now() - KEEP_MS) },
      },
    });
  }

  /** Заказ сделан: заводим его в CRM. Повтор того же сообщения безвреден. */
  async placed(dto: DtoYandexPlaced): Promise<{ numberOrder?: string }> {
    const checkout = await this.prisma.yandexCheckout.findUnique({
      where: { sessionId: dto.sessionId },
    });
    if (!checkout) throw new NotFoundException('Оформление не найдено.');
    if (checkout.status === 'CANCELLED') {
      throw new ConflictException('Заказ уже отменён.');
    }
    if (checkout.status === 'PLACED') return {};

    const order = await this.orders.createLead(
      placedLead(dto.sessionId, checkout.lead as unknown as DtoCreateLead, dto),
    );
    await this.prisma.yandexCheckout.update({
      where: { sessionId: dto.sessionId },
      data: {
        status: 'PLACED',
        lead: Prisma.DbNull,
        yandexOrderId: dto.orderId,
        yandexOrderNumber: dto.orderNumber,
        paymentMethod: dto.paymentMethod,
        orderId: 'deletedLead' in order ? null : order.id,
        placedAt: new Date(),
      },
    });
    return { numberOrder: order.numberOrder };
  }

  /** Покупатель передумал до заказа. */
  async cancelSession(sessionId: string): Promise<void> {
    const { count } = await this.prisma.yandexCheckout.updateMany({
      where: { sessionId, status: 'OPEN' },
      data: {
        status: 'CANCELLED',
        lead: Prisma.DbNull,
        cancelledAt: new Date(),
      },
    });
    if (count > 0) return;
    const known = await this.prisma.yandexCheckout.count({
      where: { sessionId },
    });
    if (!known) throw new NotFoundException('Оформление не найдено.');
  }

  /**
   * Покупатель отменил сделанный заказ.
   *
   * Статус в CRM не меняем: футболка могла уже напечататься или уехать,
   * и решать это человеку. Пишем в примечание и говорим владельцу.
   */
  async cancelOrder(yandexOrderId: string): Promise<void> {
    const checkout = await this.byOrder(yandexOrderId);
    const now = new Date();
    const { count } = await this.prisma.yandexCheckout.updateMany({
      where: { sessionId: checkout.sessionId, cancelledAt: null },
      data: { status: 'CANCELLED', cancelledAt: now },
    });
    if (count === 0) return;

    const order = checkout.orderId
      ? await this.prisma.orderPhoto.findUnique({
          where: { id: checkout.orderId },
          select: { id: true, numberOrder: true, note: true },
        })
      : null;
    const paid =
      checkout.paymentMethod === 'online'
        ? ' Он был оплачен онлайн, проверьте возврат денег.'
        : '';
    if (order) {
      const line = `❌ Покупатель отменил заказ в Яндексе ${moscowStamp(now)}.`;
      await this.prisma.orderPhoto.update({
        where: { id: order.id },
        data: { note: [line, order.note].filter(Boolean).join('\n') },
      });
    }
    const text = `❌ Покупатель отменил заказ № ${checkout.yandexOrderNumber ?? '—'} в Яндексе. В CRM это ${order?.numberOrder ?? 'уже удалённый заказ'}.${paid}`;
    await this.telegram.sendToOwner(text).catch((error: unknown) => {
      this.logger.warn(`Отмена не ушла в Telegram: ${String(error)}`);
    });
  }

  /** Ход доставки — Яндекс показывает его покупателю. */
  async progress(yandexOrderId: string) {
    const checkout = await this.byOrder(yandexOrderId);
    const order = checkout.orderId
      ? await this.prisma.orderPhoto.findUnique({
          where: { id: checkout.orderId },
          select: {
            status: true,
            statusChangedAt: true,
            ozonShipment: {
              select: { shippedAt: true, arrivedAt: true, deliveredAt: true },
            },
          },
        })
      : null;
    const started = checkout.orderId
      ? await this.prisma.statusHistory.findFirst({
          where: { orderId: checkout.orderId, toStatus: { not: 'LEAD' } },
          orderBy: { createdAt: 'asc' },
          select: { createdAt: true },
        })
      : null;
    const cancelledAt =
      checkout.cancelledAt ??
      (order?.status === 'CANCELLED' ? order.statusChangedAt : null);
    const items = checkout.items as { id: string; quantity: number }[];
    return {
      items: items.map(({ id, quantity }) => ({
        id,
        quantity,
        refused_count: cancelledAt ? quantity : 0,
      })),
      delivery_statuses: deliveryStatuses({
        createdAt: checkout.placedAt ?? checkout.createdAt,
        startedAt: started?.createdAt ?? null,
        cancelledAt,
        shipment: order?.ozonShipment ?? null,
      }),
    };
  }

  /** Страница справочника Ozon. Порядок по номеру: он не меняется. */
  async points(limit: number, offset: number) {
    const rows = await this.prisma.ozonPickupPoint.findMany({
      where: SHOWN,
      orderBy: { id: 'asc' },
      skip: offset,
      take: limit,
      select: {
        id: true,
        number: true,
        address: true,
        lat: true,
        lng: true,
        schedule: true,
      },
    });
    return {
      pickup_points: rows.flatMap((row) => pickupPoint(row) ?? []),
      total_count: await this.countPoints(),
    };
  }

  async options(pickupPointId: string) {
    const point = await this.point(pickupPointId);
    if (!point) return { delivery_options: [] };
    const { deliveryPriceOzonPvz } = await this.settings.get();
    return {
      delivery_options: [
        deliveryOption(point, deliveryPriceOzonPvz, new Date()),
      ],
    };
  }

  private async countPoints(): Promise<number> {
    if (!this.shownCount || Date.now() - this.shownCount.at > COUNT_TTL_MS) {
      const total = await this.prisma.ozonPickupPoint.count({ where: SHOWN });
      this.shownCount = { at: Date.now(), total };
    }
    return this.shownCount.total;
  }

  private async point(pickupPointId: string) {
    const id = Number(pickupPointId);
    // Номер пункта — int4 в базе: большее число уронило бы запрос.
    if (!Number.isInteger(id) || id < 1 || id > 2_147_483_647) return null;
    return this.prisma.ozonPickupPoint.findFirst({
      where: { id, ...SHOWN },
      select: { id: true, number: true, address: true, schedule: true },
    });
  }

  /** Адрес и часы пункта берём из справочника, а не из чужого запроса. */
  private async withPoint(lead: DtoCreateLead): Promise<DtoCreateLead> {
    if (lead.delivery !== 'ozon_pvz') return lead;
    const point = await this.point(lead.pickupPointId ?? '');
    if (!point) {
      throw new ConflictException('Этот пункт Ozon больше не работает.');
    }
    return {
      ...lead,
      pickupPointNumber: point.number ?? undefined,
      pickupPointAddress: point.address,
      pickupPointSchedule: point.schedule ?? undefined,
    };
  }

  private async byOrder(yandexOrderId: string) {
    const checkout = await this.prisma.yandexCheckout.findUnique({
      where: { yandexOrderId },
    });
    if (!checkout) throw new NotFoundException('Заказ не найден.');
    return checkout;
  }
}
