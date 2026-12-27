import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { EnumStatus } from 'src/generated/prisma/enums';
import { PrismaService } from 'src/prisma/prisma.service';
import { TelegramService } from 'src/telegram/telegram.service';
import { OrderPhotoService } from 'src/order-photo/order-photo.service';
import { OzonDeliveryClient } from './ozon-delivery.client';
import {
  OzonShipmentService,
  PICKUP_REMIND_AFTER_DAYS,
} from './ozon-shipment.service';
import { ACTIVE_STATUSES, OZON_PROBLEM_STATUSES } from './ozon-shipment';

/**
 * Статусы отправлений Ozon — сами, без отметок руками.
 *
 * Раз в 20 минут спрашиваем Ozon про все отправления в пути. Что из этого
 * следует для заказа:
 *  • Ozon принял посылку (едет) → фотозаказ становится «Отправлен»: ровно
 *    то, что раньше ставили руками, с начислением зарплаты по обычным
 *    правилам;
 *  • посылка лежит в пункте дольше PICKUP_REMIND_AFTER_DAYS дней →
 *    напоминание владельцу: Ozon хранит её ограниченный срок;
 *  • возврат → сообщение владельцу сразу.
 */
// 10 минут: «Отправлен» должен встать вскоре после того, как посылку сдали.
const INTERVAL_MS = 10 * 60 * 1000;
const STARTUP_DELAY_MS = 2 * 60 * 1000;
/** Отмену Ozon подтверждает за секунды; дальше проверяем реже. */
const CANCEL_CHECKS_MS = [10_000, 20_000, 30_000, 60_000, 60_000];
/** Дольше не ждём: владелец должен узнать, пока посылку не сдали. */
const CANCEL_DEADLINE_MS = 3 * 60 * 1000;

@Injectable()
export class OzonShipmentSyncService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OzonShipmentSyncService.name);
  private timers: NodeJS.Timeout[] = [];
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly client: OzonDeliveryClient,
    private readonly shipments: OzonShipmentService,
    private readonly orders: OrderPhotoService,
    private readonly telegram: TelegramService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || !this.client.configured) return;
    this.timers.push(
      setTimeout(() => void this.run(), STARTUP_DELAY_MS),
      setInterval(() => void this.run(), INTERVAL_MS),
    );
  }

  onModuleDestroy() {
    for (const t of this.timers) clearTimeout(t);
  }

  async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const active = await this.prisma.ozonShipment.findMany({
        where: {
          status: { in: [...ACTIVE_STATUSES] },
          postingNumber: { not: null },
        },
        select: { orderId: true },
      });
      for (const { orderId } of active) {
        try {
          await this.syncOne(orderId);
        } catch (e) {
          this.logger.warn(
            `Ozon: статус ${orderId} не обновлён: ${(e as Error).message}`,
          );
        }
      }
      await this.remindUncollected();
    } catch (e) {
      this.logger.error('Ozon: проход по статусам не удался', e as Error);
    } finally {
      this.running = false;
    }
  }

  /** Отмена — и, если Ozon не ответил сразу, проверка без участия человека. */
  async cancel(orderId: string) {
    const view = await this.shipments.cancel(orderId);
    if (view.shipment?.cancelling) this.watchCancel(orderId);
    return view;
  }

  private watchCancel(orderId: string, attempt = 0) {
    const delay = CANCEL_CHECKS_MS[attempt];
    if (delay === undefined) return;
    const timer = setTimeout(() => {
      this.checkCancel(orderId)
        .catch((e: unknown) => {
          this.logger.warn(
            `Ozon: отмена ${orderId} не проверена: ${(e as Error).message}`,
          );
          return true;
        })
        .then((pending) => {
          if (pending) this.watchCancel(orderId, attempt + 1);
        })
        .catch(() => undefined);
    }, delay);
    timer.unref?.();
  }

  /** Спросить Ozon об отмене. true — всё ещё ждём, запрос повторён. */
  async checkCancel(orderId: string): Promise<boolean> {
    await this.syncOne(orderId);
    if (!(await this.shipments.cancelPendingSince(orderId))) return false;
    // Отказ на повтор ничего не решает: итог скажет следующая проверка.
    await this.shipments.repeatCancel(orderId).catch(() => undefined);
    return true;
  }

  /** Срок вышел, а отмены нет — сказать владельцу, пока посылка у него. */
  private async expireCancel(orderId: string) {
    const since = await this.shipments.cancelPendingSince(orderId);
    if (!since || Date.now() - since.getTime() < CANCEL_DEADLINE_MS) return;
    await this.shipments.cancelFailed(orderId);
    const order = await this.prisma.orderPhoto.findUnique({
      where: { id: orderId },
      select: { numberOrder: true },
    });
    await this.telegram.sendToOwner(
      `⚠️ Заказ ${order?.numberOrder ?? orderId}: Ozon не отменил отправление. Не сдавайте посылку: нажмите «Отменить» ещё раз или отмените в кабинете Ozon Доставки.`,
    );
  }

  private async onChange(orderId: string, to: string) {
    const order = await this.prisma.orderPhoto.findUnique({
      where: { id: orderId },
      select: {
        numberOrder: true,
        productCategory: true,
        status: true,
        ozonShipment: { select: { createdById: true } },
      },
    });
    if (!order) return;

    // Фото: «Отгрузка создана» → «Отправлен», когда Ozon принял посылку.
    // У футболок SENT означает «передан в производство» — их не трогаем.
    if (
      ['IN_TRANSIT', 'AT_PICKUP_POINT', 'DELIVERED'].includes(to) &&
      order.productCategory === 'PHOTO' &&
      (order.status === EnumStatus.SHIPMENT_CREATED ||
        order.status === EnumStatus.READY) &&
      order.ozonShipment?.createdById
    ) {
      try {
        await this.orders.updateStatusOrder(
          orderId,
          { status: EnumStatus.SENT },
          order.ozonShipment.createdById,
          'ADMIN',
          { automatic: true },
        );
      } catch (e) {
        await this.telegram.sendToOwner(
          `⚠️ Заказ ${order.numberOrder}: Ozon принял посылку, но отметить «Отправлен» не вышло — ${(e as Error).message}. Поставьте статус руками.`,
        );
      }
    }

    // Сбой у Ozon (не подтвердилось, не приняли в пункте) — сразу владельцу.
    if (to === 'ERROR') {
      const sh = await this.prisma.ozonShipment.findUnique({
        where: { orderId },
        select: { ozonStatus: true },
      });
      const key = (sh?.ozonStatus ?? '').toUpperCase();
      const why =
        OZON_PROBLEM_STATUSES[key] ?? `статус Ozon ${sh?.ozonStatus ?? '?'}`;
      await this.prisma.ozonShipment.update({
        where: { orderId },
        data: {
          lastError: `Ozon: ${why}. Проверьте посылку в кабинете Ozon Доставки.`,
        },
      });
      await this.telegram.sendToOwner(
        `⚠️ Заказ ${order.numberOrder}: ${why}. Проверьте посылку в кабинете Ozon Доставки «фотки-доставка».`,
      );
    }

    // Клиент забрал — с этой минуты просим отзыв (review-reminder-rules):
    // Telegram-клиенту уходит само, остальным — владельцу готовым текстом
    // со ссылкой на Яндекс Карты (сайт) или Авито.
    if (to === 'DELIVERED') {
      await this.prisma.orderPhoto.updateMany({
        where: { id: orderId, pickedUpAt: null },
        data: { pickedUpAt: new Date() },
      });
    }

    if (to === 'RETURNING' || to === 'RETURNED') {
      await this.telegram.sendToOwner(
        to === 'RETURNED'
          ? `↩️ Заказ ${order.numberOrder}: посылка Ozon вернулась в пункт отгрузки. Заберите её.`
          : `↩️ Заказ ${order.numberOrder}: посылка Ozon возвращается — клиент не забрал или отказался.`,
      );
    }
  }

  /**
   * Одно отправление — со всеми последствиями для заказа. Этим же путём
   * идёт кнопка «Обновить статус»: иначе ручное обновление меняло бы
   * статус посылки, но «Отправлен» и «клиент забрал» не ставились бы,
   * и просьба об отзыве не ушла бы.
   */
  async syncOne(orderId: string): Promise<void> {
    const change = await this.shipments.sync(orderId);
    if (change?.to) await this.onChange(orderId, change.to);
    if (change?.unknownStatus) {
      await this.reportUnknown(orderId, change.unknownStatus);
    }
    await this.expireCancel(orderId);
  }

  /**
   * Новый, незнакомый статус Ozon — владельцу один раз на каждое название.
   * Документация Ozon закрыта, и все статусы мы узнаём только вживую: так
   * сразу видно, если посылка «застряла» в статусе, которого CRM не поняла.
   */
  private reportedStatuses = new Set<string>();
  private async reportUnknown(orderId: string, status: string) {
    if (this.reportedStatuses.has(status)) return;
    this.reportedStatuses.add(status);
    const order = await this.prisma.orderPhoto.findUnique({
      where: { id: orderId },
      select: { numberOrder: true },
    });
    this.logger.warn(
      `Ozon: незнакомый статус «${status}» у ${order?.numberOrder}`,
    );
    await this.telegram.sendToOwner(
      `ℹ️ Ozon прислал незнакомый статус «${status}» (заказ ${order?.numberOrder ?? orderId}). ` +
        'Если посылку уже сдали или клиент её забрал, а статус в CRM не сменился, — перешлите это сообщение разработчику.',
    );
  }

  /** Посылка ждёт в пункте слишком долго — напомнить один раз. */
  private async remindUncollected() {
    const border = new Date(
      Date.now() - PICKUP_REMIND_AFTER_DAYS * 24 * 60 * 60 * 1000,
    );
    const stale = await this.prisma.ozonShipment.findMany({
      where: {
        status: 'AT_PICKUP_POINT',
        arrivedAt: { lt: border },
        ownerRemindedAt: null,
      },
      include: {
        order: {
          select: {
            numberOrder: true,
            recipientName: true,
            recipientPhone: true,
          },
        },
      },
    });
    for (const s of stale) {
      const ok = await this.telegram.sendToOwner(
        `📦 Заказ ${s.order.numberOrder}: посылка ждёт в пункте Ozon с ${s.arrivedAt?.toLocaleDateString('ru-RU')} — клиент не забирает.` +
          ` Напомните ${s.order.recipientName ?? 'клиенту'}${s.order.recipientPhone ? ` (${s.order.recipientPhone})` : ''}, иначе Ozon вернёт её.`,
      );
      if (ok) {
        await this.prisma.ozonShipment.update({
          where: { id: s.id },
          data: { ownerRemindedAt: new Date() },
        });
      }
    }
  }
}
