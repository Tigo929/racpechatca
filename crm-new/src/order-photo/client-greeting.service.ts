import { Injectable, Logger } from '@nestjs/common';
import { EnumCommunication } from 'src/generated/prisma/enums';
import { PrismaService } from 'src/prisma/prisma.service';
import { tshirtTitle } from './lead-tshirt-position';
import { tshirtSizeLabel } from './tshirt-size';
import {
  clientNameFromNote,
  telegramUsernameFromUrl,
  type GreetingStatus,
} from './client-greeting';
import { cloudStateFromNote } from './cloud-link';
import { renderGreeting } from './greeting-message';
import { urgentDeliveryUnknown } from './urgent-delivery-choice';
import {
  urgentDeliveryOptions,
  type UrgentDeliveryOrder,
} from 'src/client-message/urgent-delivery-ask';

/**
 * Очередь первых сообщений клиентам с сайта.
 *
 * Зачем отдельный механизм. Бот Telegram написать первым не может: площадка
 * разрешает ему отвечать только тем, кто сам начал диалог. У заявки с сайта
 * такого диалога нет — есть только никнейм, введённый руками. Поэтому первое
 * сообщение отправляет воркер от лица рабочего аккаунта, а CRM отдаёт ему
 * очередь и запоминает итог.
 *
 * CRM сама ничего не отправляет намеренно: здесь нет и не должно быть
 * доступа к личному аккаунту.
 */

/**
 * Насколько старую заявку ещё уместно приветствовать.
 *
 * Воркер может простоять сутки — упал контейнер, перевыпускали сессию.
 * Написать «здравствуйте, вы оставляли заявку» через неделю хуже, чем
 * не написать вовсе: человек уже либо заказал, либо забыл.
 */
const MAX_AGE_HOURS = 12;

/**
 * Тот же срок давности в миллисекундах — для сторожа очереди.
 *
 * Экспортируется, чтобы у сторожа и у самой очереди он был общим: разойдись
 * они, сторож тревожил бы о заявках, которые очередь уже не приветствует.
 */
export const GREETING_MAX_AGE_MS = MAX_AGE_HOURS * 60 * 60 * 1000;
/** Через сколько повторить приветствие после «flood»: запрет Telegram временный. */
const GREETING_FLOOD_RETRY_MS = 60 * 60 * 1000;

/** Сколько ждём пересчёта папки по ссылке, прежде чем поздороваться. */
const CLOUD_WAIT_MS = 3 * 60 * 1000;

const photoPrintSum = (items: { pricePosition: number }[]): number =>
  items.reduce((sum, item) => sum + (item.pricePosition ?? 0), 0);

/** Заявки сайта помечены этим префиксом в externalRequestId. */
export const SITE_LEAD_PREFIX = 'web-photo';

export interface PendingGreeting {
  id: string;
  numberOrder: string;
  username: string;
  name: string | null;
  /** Направление заказа: под него выбирается текст сообщения. */
  category: string;
  /** Все позиции заказа — их человек и должен узнать в сообщении. */
  items: { title: string; quantity: number }[];
  /** Стоимость доставки, ₽. Ноль — самовывоз. */
  deliveryCost: number;
  /** Способ получения: под него подбирается строка в сообщении. */
  deliveryMethod: string;
  deliveryMkadKm: number | null;
  /** Итог заказа вместе с доставкой, ₽ — ровно то, что заплатит клиент. */
  total: number;
  createdAt: Date;
  /**
   * Готовый текст сообщения.
   *
   * Собирает его CRM, а не воркер: тот же текст нужен менеджеру в панели,
   * когда клиент оставил не телеграм и написать автоматически нельзя. Две
   * сборки одного текста разошлись бы при первой правке.
   */
  text: string;
}

@Injectable()
export class ClientGreetingService {
  private readonly logger = new Logger(ClientGreetingService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Кому ещё не писали.
   *
   * Отбор нарочно узкий: только заявки с сайта (у заказов с Авито переписка
   * уже идёт на площадке), только телеграм, только свежие и только те, где
   * никнейм разобрался. Заказ с нечитаемым никнеймом сразу помечается
   * `not_found`, иначе он вечно висел бы в очереди и его пытались бы
   * разобрать при каждом опросе.
   */
  async pending(limit: number): Promise<PendingGreeting[]> {
    const since = new Date(Date.now() - GREETING_MAX_AGE_MS);

    const rows = await this.prisma.orderPhoto.findMany({
      where: {
        /*
         * Ещё не писали — или Telegram ответил «flood» (временный запрет
         * писать незнакомым) больше часа назад. Раньше flood закрывал заказ
         * навсегда: 03.12.2026 шесть клиентов так и не получили приветствие,
         * хотя запрет через несколько часов сняли.
         */
        OR: [
          { clientGreetedAt: null },
          {
            clientGreetStatus: 'flood',
            clientGreetedAt: {
              lte: new Date(Date.now() - GREETING_FLOOD_RETRY_MS),
            },
          },
        ],
        communicationPlatform: EnumCommunication.TELEGRAM,
        externalRequestId: { startsWith: SITE_LEAD_PREFIX },
        createdAt: { gte: since },
      },
      orderBy: { createdAt: 'asc' },
      take: Math.min(Math.max(limit, 1), 50),
      select: {
        id: true,
        numberOrder: true,
        urlCommunication: true,
        note: true,
        recipientPhone: true,
        createdAt: true,
        productCategory: true,
        totalOrder: true,
        deliveryCost: true,
        deliveryMethod: true,
        deliveryMkadKm: true,
        // Загружены ли фотографии на сайте: от этого зависит, просить их
        // прислать или подтвердить, что они уже у нас.
        photosArchiveUrl: true,
        // Позиция нужна ради названия товара и тиража: письмо «ваш заказ
        // 10 фото в стиле Polaroid» человек читает как ответ на своё
        // действие, а «вы оставили заявку» — как рассылку.
        // Все позиции, а не первая: в заказе может быть несколько форматов,
        // и человек должен узнать в сообщении именно то, что заказывал.
        isUrgent: true,
        pickupPointAddress: true,
        items: {
          select: { formatPaper: true, quantity: true, pricePosition: true },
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
        canvasItems: { select: { formatCanvas: true, quantity: true } },
      },
    });

    const ready: PendingGreeting[] = [];
    for (const row of rows) {
      // Папку по ссылке ещё считаем — подождём, чтобы назвать сумму сразу.
      if (
        cloudStateFromNote(row.note)?.pending &&
        Date.now() - row.createdAt.getTime() < CLOUD_WAIT_MS
      ) {
        continue;
      }
      const username = telegramUsernameFromUrl(row.urlCommunication);
      if (!username) {
        // Разобрать нечего — закрываем сразу, а не отдаём воркеру.
        await this.mark(row.id, 'not_found');
        this.logger.warn(
          `Заказ ${row.numberOrder}: никнейм не разобрался из «${row.urlCommunication}»`,
        );
        continue;
      }
      const items = [
        ...row.items.map((i) => ({
          title: i.formatPaper.trim(),
          quantity: i.quantity,
        })),
        ...row.canvasItems.map((i) => ({
          title: i.formatCanvas.trim(),
          quantity: i.quantity,
        })),
        ...row.tshirtItems.map((i) => ({
          title: `${tshirtTitle(i)}, размер ${tshirtSizeLabel(i.size)}`,
          quantity: i.quantity,
        })),
      ].filter((i) => i.title);

      const data = {
        name: clientNameFromNote(row.note),
        numberOrder: row.numberOrder,
        category: row.productCategory,
        photosUploaded: Boolean(row.photosArchiveUrl),
        items,
        deliveryCost: row.deliveryCost ?? 0,
        deliveryMethod: row.deliveryMethod,
        deliveryMkadKm: row.deliveryMkadKm,
        note: row.note,
        recipientPhone: row.recipientPhone,
        urgentOptions: await this.urgentOptions(row),
        printSum: photoPrintSum(row.items),
        total: row.totalOrder ?? 0,
      };

      ready.push({
        id: row.id,
        username,
        createdAt: row.createdAt,
        // Это сообщение отправит живой аккаунт, а он разбирает markdown:
        // номер заказа уходит моноширинным, и клиент копирует его нажатием.
        text: renderGreeting(data, 'telegram'),
        ...data,
      });
    }
    return ready;
  }

  /**
   * Текст сообщения для конкретного заказа — для панели.
   *
   * Автоматически пишем только в телеграм: MAX, почта и голый телефон
   * так не открываются. Раньше менеджер сочинял такому клиенту сообщение
   * сам, и оно отличалось от того, что получают остальные. Здесь он
   * копирует ровно тот же текст, который отправил бы воркер.
   */
  async textFor(id: string): Promise<string | null> {
    const row = await this.prisma.orderPhoto.findUnique({
      where: { id },
      select: {
        numberOrder: true,
        note: true,
        recipientPhone: true,
        productCategory: true,
        totalOrder: true,
        deliveryCost: true,
        deliveryMethod: true,
        deliveryMkadKm: true,
        photosArchiveUrl: true,
        isUrgent: true,
        pickupPointAddress: true,
        items: {
          select: { formatPaper: true, quantity: true, pricePosition: true },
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
        canvasItems: { select: { formatCanvas: true, quantity: true } },
      },
    });
    if (!row) return null;

    const items = [
      ...row.items.map((i) => ({
        title: i.formatPaper.trim(),
        quantity: i.quantity,
      })),
      ...row.canvasItems.map((i) => ({
        title: i.formatCanvas.trim(),
        quantity: i.quantity,
      })),
      ...row.tshirtItems.map((i) => ({
        title: `${tshirtTitle(i)}, размер ${tshirtSizeLabel(i.size)}`,
        quantity: i.quantity,
      })),
    ].filter((i) => i.title);

    return renderGreeting({
      name: clientNameFromNote(row.note),
      numberOrder: row.numberOrder,
      category: row.productCategory,
      photosUploaded: Boolean(row.photosArchiveUrl),
      items,
      deliveryCost: row.deliveryCost ?? 0,
      deliveryMethod: row.deliveryMethod,
      deliveryMkadKm: row.deliveryMkadKm,
      note: row.note,
      recipientPhone: row.recipientPhone,
      urgentOptions: await this.urgentOptions(row),
      printSum: photoPrintSum(row.items),
      total: row.totalOrder ?? 0,
    });
  }

  /** Варианты получения для срочного заказа; null — спрашивать нечего. */
  private async urgentOptions(
    row: UrgentDeliveryOrder & {
      isUrgent?: boolean | null;
      deliveryMethod?: string | null;
    },
  ): Promise<string | null> {
    if (!urgentDeliveryUnknown(row)) return null;
    const settings = await this.prisma.partnerSettings.findUnique({
      where: { id: 'default' },
      select: { deliveryPriceOzonPvz: true },
    });
    return urgentDeliveryOptions(row, settings?.deliveryPriceOzonPvz ?? 300);
  }

  /**
   * Итог попытки.
   *
   * Отметка ставится в любом случае, даже при отказе: заказ, которому нельзя
   * написать, должен уйти из очереди, а не собирать попытки до бесконечности.
   * Разница между «написали» и «не смогли» видна в `clientGreetStatus`.
   */
  async mark(id: string, status: GreetingStatus): Promise<void> {
    await this.prisma.orderPhoto.update({
      where: { id },
      data: { clientGreetedAt: new Date(), clientGreetStatus: status },
    });
  }
}
