import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import sharp from 'sharp';
import { ApprovalStorageService } from 'src/approval/approval-storage.service';
import { StickerService } from 'src/order-photo/sticker.service';
import { PrismaService } from 'src/prisma/prisma.service';
import {
  PartnerActionService,
  partnerActionStatus,
} from 'src/telegram/partner-action.service';
import { decodeOriginalName } from 'src/utils/original-name';
import {
  deliveryQrContentType,
  DeliveryQrStorageService,
} from './delivery-qr-storage.service';
import { PartnerSettingsService } from './partner-settings.service';
import {
  buildProductionOrder,
  cm,
  isOpenForPartner,
  PRODUCTION_ACTIONS,
  PRODUCTION_ORDER_SCOPE,
  productionOrderSelect,
  productionPrints,
  productionStatus,
  productionUpdatedAt,
  type ProductionOrder,
  type ProductionPrint,
  type ProductionStatusCode,
} from './production-order';
import { getTechSpecPaths } from './tech-spec-paths';
import { TechSpecStorageService } from './tech-spec-storage.service';

const DEFAULT_LIMIT = 100;
/** Имя задал портал исполнителя: одно и то же и для типа, и для id. */
const DELIVERY_QR = 'delivery_qr';
const MM_PER_INCH = 25.4;

export interface PartnerFile {
  buffer: Buffer;
  contentType: string;
  filename: string;
}

@Injectable()
export class PartnerProductionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: PartnerSettingsService,
    private readonly techSpecs: TechSpecStorageService,
    private readonly prints: ApprovalStorageService,
    private readonly sticker: StickerService,
    private readonly actions: PartnerActionService,
    private readonly deliveryQr: DeliveryQrStorageService,
  ) {}

  /**
   * Заявки, изменившиеся с указанной даты, от старых изменений к новым.
   *
   * Дата изменения считается из заказа и его макетов вместе, базе такое
   * не отсортировать. Поэтому сначала берём одни даты, выбираем страницу
   * и только её читаем целиком.
   */
  async list(query: {
    updatedSince?: string;
    limit?: number;
    cursor?: string;
  }) {
    const since = query.updatedSince ? parseSince(query.updatedSince) : null;
    const cursor = query.cursor ? parseCursor(query.cursor) : null;
    const limit = query.limit ?? DEFAULT_LIMIT;

    const dates = await this.prisma.orderPhoto.findMany({
      where: PRODUCTION_ORDER_SCOPE,
      select: {
        id: true,
        updatedAt: true,
        approvals: {
          where: productionOrderSelect.approvals.where,
          select: { updatedAt: true },
        },
      },
    });
    const found = dates
      .map((order) => ({
        id: order.id,
        at: productionUpdatedAt(order).getTime(),
      }))
      .filter(({ at }) => since === null || at >= since)
      .filter(
        ({ id, at }) =>
          !cursor || at > cursor.at || (at === cursor.at && id > cursor.id),
      )
      .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
    const page = found.slice(0, limit);

    const [rows, { partnerRateBasisPoints }, deleted] = await Promise.all([
      this.prisma.orderPhoto.findMany({
        where: { id: { in: page.map(({ id }) => id) } },
        select: productionOrderSelect,
      }),
      this.settings.get(),
      this.deletedSince(since),
    ]);
    const byId = new Map(rows.map((row) => [row.id, row]));
    const hasMore = found.length > page.length;
    const last = page.at(-1);

    return {
      orders: page.flatMap(({ id }) => {
        const order = byId.get(id);
        return order
          ? [buildProductionOrder(order, partnerRateBasisPoints)]
          : [];
      }),
      has_more: hasMore,
      next_cursor:
        hasMore && last
          ? `${new Date(last.at).toISOString()}_${last.id}`
          : null,
      deleted,
    };
  }

  /**
   * Заявки, которые удалили в CRM уже после отправки в «Тз».
   *
   * Из списка такая просто исчезает, и портал продолжал бы её печатать.
   * Признак «была в теме» лежит в снимке корзины.
   */
  private async deletedSince(since: number | null) {
    const rows = await this.prisma.orderDeletion.findMany({
      where: {
        productCategory: PRODUCTION_ORDER_SCOPE.productCategory,
        restoredAt: null,
        ...(since === null ? {} : { deletedAt: { gte: new Date(since) } }),
        AND: [
          {
            snapshot: { path: ['order', 'isMarketplacePrint'], equals: false },
          },
          { snapshot: { path: ['order', 'partnerTgMessageId'], gt: 0 } },
        ],
      },
      orderBy: { deletedAt: 'asc' },
      select: { orderId: true, numberOrder: true, deletedAt: true },
    });
    return rows.map((row) => ({
      id: row.orderId,
      number: row.numberOrder,
      deleted_at: row.deletedAt,
    }));
  }

  /** Что можно скачать по заявке. */
  async files(id: string) {
    const order = await this.load(id);
    const url = (fileId: string) =>
      `/partner/production-orders/${order.id}/files/${fileId}`;

    const sheets = getTechSpecPaths(order).map((filename, index) => ({
      id: `sheet-${index + 1}`,
      type: 'approval_sheet',
      content_type: filename.endsWith('.pdf')
        ? 'application/pdf'
        : 'image/webp',
      url: url(`sheet-${index + 1}`),
    }));

    const prints = await Promise.all(
      productionPrints(order).map(async (print) => {
        const fileId = printFileId(print);
        const source = await this.prints
          .readPrintSource(print.state.printFile)
          .catch(() => null);
        if (!source) return null;
        const meta = await sharp(source.buffer).metadata();
        const turned = (meta.orientation ?? 1) >= 5;
        return {
          id: fileId,
          type: 'print',
          content_type: 'image/png',
          item_id: print.itemId,
          side: print.side,
          width_cm: cm(print.state.widthMm),
          height_cm: cm(print.state.heightMm),
          width_px: turned ? meta.height : meta.width,
          height_px: turned ? meta.width : meta.height,
          // false — исходника нет, отдаём сжатую копию из CRM.
          original: source.original,
          transparent_background: await hasTransparency(source.buffer),
          original_name: print.state.printOriginalName
            ? decodeOriginalName(print.state.printOriginalName)
            : null,
          url: url(fileId),
        };
      }),
    );

    return {
      id: order.id,
      number: order.numberOrder,
      files: [
        ...sheets,
        ...prints.filter((print) => print !== null),
        // Стикер собирается из футболок: без них его нет и в Telegram.
        ...(order.tshirtItems.length > 0
          ? [
              {
                id: 'sticker',
                type: 'sticker',
                content_type: 'application/pdf',
                url: url('sticker'),
              },
            ]
          : []),
        ...(order.deliveryQrFile
          ? [
              {
                id: DELIVERY_QR,
                type: DELIVERY_QR,
                content_type: deliveryQrContentType(order.deliveryQrFile),
                url: url(DELIVERY_QR),
              },
            ]
          : []),
      ],
    };
  }

  async file(id: string, fileId: string): Promise<PartnerFile> {
    const order = await this.load(id);

    if (fileId === 'sticker') {
      const sticker = await this.sticker.generateTshirtSticker(order.id);
      return { ...sticker, contentType: 'application/pdf' };
    }

    if (fileId === DELIVERY_QR && order.deliveryQrFile) {
      const { buffer, contentType } = await this.deliveryQr.read(
        order.deliveryQrFile,
      );
      return {
        buffer,
        contentType,
        filename: `${order.numberOrder}-${DELIVERY_QR}.${order.deliveryQrFile.split('.').pop()}`,
      };
    }

    const sheet = /^sheet-(\d{1,2})$/.exec(fileId);
    const sheetFile = sheet && getTechSpecPaths(order)[Number(sheet[1]) - 1];
    if (sheetFile) {
      const { buffer, contentType } = await this.techSpecs.read(sheetFile);
      return {
        buffer,
        contentType,
        filename: `${order.numberOrder}-${fileId}.${sheetFile.split('.').pop()}`,
      };
    }

    const print = productionPrints(order).find(
      (one) => printFileId(one) === fileId,
    );
    if (!print) throw new NotFoundException('Файл не найден');
    const { buffer } = await this.prints.readPrintSource(print.state.printFile);
    return {
      buffer: await toPrintPng(buffer, print.state.widthMm),
      contentType: 'image/png',
      filename: `${order.numberOrder}-${fileId}.png`,
    };
  }

  /** То же, что кнопка под заявкой: статус меняется и здесь, и в Telegram. */
  async setStatus(id: string, code: ProductionStatusCode) {
    const order = await this.load(id);
    if (!isOpenForPartner(order.status)) {
      throw new ConflictException(
        `Заявка уже закрыта: ${productionStatus(order.status).label}`,
      );
    }
    const action = PRODUCTION_ACTIONS[code];
    // Повтор запроса не должен плодить записи в истории заказа.
    const changed = partnerActionStatus(action) !== order.status;
    const status = changed
      ? await this.actions.apply(
          order,
          action,
          'partner-portal',
          order.partnerTgChatId && order.partnerTgMessageId
            ? {
                chatId: order.partnerTgChatId,
                messageId: order.partnerTgMessageId,
              }
            : null,
        )
      : order.status;
    const { code: current, label } = productionStatus(status);
    return {
      id: order.id,
      number: order.numberOrder,
      status: current,
      status_label: label,
      changed,
    };
  }

  /** Чужая заявка и несуществующая отвечают одинаково. */
  private async load(id: string): Promise<ProductionOrder> {
    const order = await this.prisma.orderPhoto.findFirst({
      where: { ...PRODUCTION_ORDER_SCOPE, id },
      select: productionOrderSelect,
    });
    if (!order) throw new NotFoundException('Заявка не найдена');
    return order;
  }
}

/** В id — номер макета: новая версия принта получает новую ссылку. */
function printFileId({ approvalId, side }: ProductionPrint): string {
  return `print-${approvalId}-${side.toLowerCase()}`;
}

/** Дата без времени — начало дня по Москве, как её понимают люди. */
function parseSince(value: string): number {
  const at = Date.parse(
    /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00+03:00` : value,
  );
  if (Number.isNaN(at)) {
    throw new BadRequestException(
      'updatedSince: нужна дата, например 2026-12-25 или 2026-12-25T10:00:00Z',
    );
  }
  return at;
}

function parseCursor(value: string): { at: number; id: string } {
  const [date, id] = value.split('_');
  const at = Date.parse(date);
  if (Number.isNaN(at) || !id) {
    throw new BadRequestException(
      'cursor: передайте next_cursor без изменений',
    );
  }
  return { at, id };
}

/** Есть ли у принта прозрачный фон на самом деле, а не только альфа-канал. */
async function hasTransparency(buffer: Buffer): Promise<boolean> {
  const { hasAlpha } = await sharp(buffer).metadata();
  return Boolean(hasAlpha) && !(await sharp(buffer).stats()).isOpaque;
}

/**
 * PNG для печати. Загруженный PNG уходит байт в байт, остальное сохраняем
 * без потерь и подписываем плотностью, чтобы файл открылся в размере печати.
 */
async function toPrintPng(buffer: Buffer, widthMm: number): Promise<Buffer> {
  const {
    format,
    orientation,
    width = 0,
    height = 0,
  } = await sharp(buffer).metadata();
  const turned = (orientation ?? 1) >= 5;
  if (format === 'png' && (orientation ?? 1) === 1) return buffer;
  const density = Math.round(
    ((turned ? height : width) / widthMm) * MM_PER_INCH,
  );
  return sharp(buffer)
    .rotate()
    .keepIccProfile()
    .withMetadata({ density })
    .png()
    .toBuffer();
}
