import { get as httpsGet } from 'node:https';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { EnumStatus } from 'src/generated/prisma/enums';
import { PrismaService } from 'src/prisma/prisma.service';
import {
  cloudCountLine,
  cloudPendingLine,
  findCloudLink,
  leadProductFromNote,
  withCloudLine,
  type CloudCount,
  type CloudLink,
} from './cloud-link';
import { countCloudPhotos, type HttpAnswer } from './cloud-count';
import type { DtoCreateLead } from './dto/create-lead.dto';
import { freeDeliveryFrom } from './free-delivery';
import { OrderItemService } from './order-item.service';
import { urgentLeadFee } from './urgent-lead';

/**
 * Сколько ждём облако, пока заявка принимается. Сайт даёт CRM десять
 * секунд, а клиент в это время смотрит на кнопку «Отправляем».
 */
const LEAD_BUDGET_MS = 5_000;
/** Пересчёт в фоне и по кнопке: спешить некуда, папка бывает большой. */
const SLOW_BUDGET_MS = 40_000;
/** Когда повторять, если облако не ответило при приёме заявки. */
const RETRY_DELAYS_MS = [5_000, 30_000, 90_000];
const PRICE_TIMEOUT_MS = 2_500;
/** Список файлов на тысячи строк — это сотни килобайт, не больше. */
const MAX_BODY_BYTES = 20 * 1024 * 1024;

/** Обращение с формы обратной связи: товара в нём нет. */
const CONTACT_SLUG = 'obraschenie';

/** Что выяснили по ссылке до того, как завести заказ. */
export interface LeadCloud {
  dto: DtoCreateLead;
  /** Строка в примечание и в уведомление владельцу. */
  line: string;
  /** Облако не ответило — досчитаем в фоне. */
  retry: boolean;
}

/**
 * Фотографии по ссылке: пересчитать папку и вписать количество в заказ.
 *
 * Правило одно: количество и цену ставим, только пока их не поставил
 * человек. Уже вписанную позицию меняет кнопка в карточке, сама CRM её не
 * трогает.
 */
@Injectable()
export class CloudPhotosService {
  private readonly logger = new Logger(CloudPhotosService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly items: OrderItemService,
  ) {}

  count(link: CloudLink, budgetMs: number): Promise<CloudCount> {
    return countCloudPhotos(link, httpGet, budgetMs);
  }

  /**
   * Цена за штуку при таком тираже — из прайса сайта.
   *
   * Второго прайса в CRM нет намеренно: он разошёлся бы с витриной при
   * первой же смене цен. Не ответил сайт — null, цену впишет менеджер.
   */
  async unitPrice(slug: string, quantity: number): Promise<number | null> {
    if (!/^[a-z0-9-]+$/.test(slug) || quantity < 1) return null;
    const base = (
      process.env.SITE_API_URL ?? 'http://photo-api-1:4000/api'
    ).replace(/\/$/, '');
    try {
      const response = await fetch(
        `${base}/products/${slug}/quote?quantity=${quantity}`,
        { signal: AbortSignal.timeout(PRICE_TIMEOUT_MS) },
      );
      if (!response.ok) return null;
      const quote = (await response.json()) as { unitPrice?: unknown };
      const price = quote.unitPrice;
      return typeof price === 'number' && Number.isInteger(price) && price > 0
        ? price
        : null;
    } catch (error) {
      this.logger.warn(`Сайт не назвал цену ${slug}: ${String(error)}`);
      return null;
    }
  }

  /**
   * Заявка со ссылкой вместо файлов: узнать тираж и цену до того, как
   * заведём заказ. Тогда позиция, сумма, уведомление владельцу и ответ
   * клиенту собираются обычным путём, как у заявки с загруженными фото.
   *
   * null — заявка обычная, делать нечего.
   */
  async prepareLead(dto: DtoCreateLead): Promise<LeadCloud | null> {
    if ((dto.quantity ?? 0) > 0 || (dto.items?.length ?? 0) > 0) return null;
    if (dto.productCategory && dto.productCategory !== 'PHOTO') return null;
    if (!dto.productSlug || dto.productSlug === CONTACT_SLUG) return null;
    const link = findCloudLink(
      dto.cloudLink ?? dto.comment ?? dto.description ?? '',
    );
    if (!link) return null;

    const count = await this.count(link, LEAD_BUDGET_MS);
    if (count.status !== 'ok') {
      const retry = count.status === 'failed';
      return {
        dto,
        line: retry ? cloudPendingLine(link) : cloudCountLine(link, count),
        retry,
      };
    }
    const unitPrice = await this.unitPrice(dto.productSlug, count.photos);
    return {
      dto: {
        ...dto,
        quantity: count.photos,
        // Сайт не назвал цену — количество всё равно не теряем.
        unitPrice: unitPrice ?? 0,
        total: (unitPrice ?? 0) * count.photos,
      },
      line: cloudCountLine(link, count),
      retry: unitPrice === null,
    };
  }

  /** Досчитать в фоне то, что не удалось при приёме заявки. */
  retryLater(orderId: string, attempt = 0): void {
    const delay = RETRY_DELAYS_MS[attempt];
    if (delay === undefined) return;
    const timer = setTimeout(() => {
      this.recount(orderId)
        .then(({ status, applied }) => {
          // Не вписали — облако или сайт ещё молчат: пробуем снова.
          if (status === 'failed' || (status === 'ok' && !applied)) {
            this.retryLater(orderId, attempt + 1);
          }
        })
        .catch((error: unknown) =>
          this.logger.warn(
            `Заказ ${orderId}: фото по ссылке не досчитаны: ${String(error)}`,
          ),
        );
    }, delay);
    timer.unref?.();
  }

  /**
   * Пересчитать папку заказа.
   *
   * Количество вписывается само, если его ещё нет. `replace` — менеджер
   * нажал «Вписать»: тогда меняем и уже заполненную позицию, но только
   * когда она одна, иначе неясно, какую из строк клиент дополнил.
   */
  async recount(
    orderId: string,
    options: { replace?: boolean } = {},
  ): Promise<{
    status: CloudCount['status'];
    photos: number | null;
    applied: boolean;
  }> {
    const order = await this.prisma.orderPhoto.findUnique({
      where: { id: orderId },
      select: { note: true },
    });
    if (!order) throw new NotFoundException('Заказ не найден');
    const link = findCloudLink(order.note);
    if (!link) {
      throw new BadRequestException('В примечании нет ссылки на облако.');
    }

    const count = await this.count(link, SLOW_BUDGET_MS);
    const line = cloudCountLine(link, count);
    // Примечание перечитываем: пока считали, его могли поправить.
    await this.prisma.$transaction(async (tx) => {
      const fresh = await tx.orderPhoto.findUnique({
        where: { id: orderId },
        select: { note: true },
      });
      if (!fresh) return;
      await tx.orderPhoto.update({
        where: { id: orderId },
        data: { note: withCloudLine(fresh.note, line) },
      });
    });

    if (count.status !== 'ok') {
      return { status: count.status, photos: null, applied: false };
    }
    const applied = await this.apply(
      orderId,
      count.photos,
      options.replace ?? false,
    );
    return { status: 'ok', photos: count.photos, applied };
  }

  private async apply(
    orderId: string,
    photos: number,
    replace: boolean,
  ): Promise<boolean> {
    const order = await this.prisma.orderPhoto.findUnique({
      where: { id: orderId },
      select: {
        note: true,
        status: true,
        isUrgent: true,
        productCategory: true,
        deliveryCost: true,
        items: {
          select: { id: true, quantity: true, price: true, isFreePrice: true },
        },
      },
    });
    if (!order || order.productCategory !== 'PHOTO') return false;

    const product = leadProductFromNote(order.note);
    const only = order.items.length === 1 ? order.items[0] : undefined;
    /*
      Пустая позиция — та, что завела сама CRM: без количества либо с
      количеством, но без цены, если сайт её тогда не назвал. Строка за 0 ₽
      с другим количеством — перепечатка или подарок, её вписал человек.
    */
    const isEmpty =
      only !== undefined &&
      (only.quantity <= 0 ||
        (only.price <= 0 &&
          only.quantity === photos &&
          order.status === EnumStatus.LEAD));
    const target = isEmpty || replace ? only : undefined;
    if (!target && order.items.length > 0) return false;
    if (!target && !product) return false;
    if (target?.isFreePrice) return false;

    const price =
      target && target.price > 0
        ? target.price
        : product
          ? ((await this.unitPrice(product.slug, photos)) ?? 0)
          : 0;

    /*
      Первая сумма заявки: от неё зависят бесплатная доставка и надбавка за
      срочность — как у заявки с загруженными фото. Дальше сумму ведёт
      человек, и чужие решения о доставке не переигрываем.
    */
    // Количество то же, а цены так и нет — менять нечего.
    if (target && target.quantity === photos && target.price === price) {
      return false;
    }
    const wasEmpty = !target || isEmpty;
    const sum = price * photos;
    if (wasEmpty && sum > 0 && order.status === EnumStatus.LEAD) {
      const freeFrom = freeDeliveryFrom(order.productCategory);
      const data = {
        ...(order.isUrgent ? { urgencyFee: urgentLeadFee(sum) } : {}),
        ...((order.deliveryCost ?? 0) > 0 && freeFrom > 0 && sum >= freeFrom
          ? { deliveryCost: 0 }
          : {}),
      };
      if (Object.keys(data).length > 0) {
        await this.prisma.orderPhoto.update({ where: { id: orderId }, data });
      }
    }

    // Итог заказа пересчитает тот же код, что и при правке руками.
    if (target) {
      await this.items.updateItemOrder(target.id, { quantity: photos, price });
    } else if (product) {
      await this.items.addItemToOrder(orderId, {
        formatPaper: product.name.slice(0, 100),
        typePaper: product.matte ? 'MATTE' : 'GLOSS',
        quantity: photos,
        price,
      });
    }
    return true;
  }
}

/**
 * Запрос к облаку: только чтение, без перехода по перенаправлениям.
 *
 * Не `fetch`: он даёт каждому адресу четверть секунды на соединение и
 * уходит на IPv6, которого на сервере нет, — Google из-за этого отвечал
 * через раз. Здесь IPv4 и обычный срок ожидания.
 */
export function httpGet(url: string, timeoutMs: number): Promise<HttpAnswer> {
  return new Promise((resolve, reject) => {
    const request = httpsGet(
      url,
      {
        family: 4,
        signal: AbortSignal.timeout(Math.max(1, timeoutMs)),
        headers: {
          'user-agent': 'Mozilla/5.0',
          'accept-language': 'ru,en;q=0.8',
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;
        response.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_BODY_BYTES) {
            request.destroy(new Error('Ответ облака слишком большой'));
            return;
          }
          chunks.push(chunk);
        });
        response.on('error', reject);
        response.on('end', () =>
          resolve({
            status: response.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        );
      },
    );
    request.on('error', reject);
  });
}
