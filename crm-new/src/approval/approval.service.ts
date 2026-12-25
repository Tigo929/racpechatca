import { isClientItemPosition } from 'src/order-photo/client-item';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from 'src/generated/prisma/client';
import type {
  EnumApprovalSide,
  EnumTshirtSize,
} from 'src/generated/prisma/enums';
import { PrismaService } from 'src/prisma/prisma.service';
import { fullWidthPlacement, isCalibrated } from './approval-geometry';
import { realPrintSize, DEFAULT_WIDTH_MM } from './approval-print-size';
import {
  missingSides,
  requiredApprovalSides,
  sheetPrintLocations,
  SIDE_NAME,
} from './approval-sides';
import {
  filledSides,
  parseSides,
  tenth,
  type ApprovalSideState,
  type ApprovalSides,
} from './approval-state';
import {
  ApprovalStorageService,
  type UploadedImage,
} from './approval-storage.service';
import {
  ApprovalRenderService,
  type RenderSideInput,
} from './approval-render.service';
import { tshirtColorKey, tshirtColorLabel } from '../order-photo/tshirt-color';
import { tshirtSizeLabel } from '../order-photo/tshirt-size';
import { MockupService } from './mockup.service';
import { DtoCreateApproval } from './dto/create-approval.dto';
import { DtoUpdateApproval } from './dto/update-approval.dto';
import { deliverySelect } from './approval-delivery-state';
import { randomUUID } from 'node:crypto';

const approvalInclude = {
  createdBy: { select: { id: true, username: true } },
  telegramDelivery: { select: deliverySelect },
  // Позиция, к которой относится макет: по ней в списке видно, какой из
  // заказанных размеров согласован, а какой ещё нет.
  item: { select: { id: true, color: true, size: true, quantity: true } },
  order: {
    select: {
      items: { select: { printOnClientItem: true, formatPaper: true } },
      // printLocation: по нему интерфейс показывает только нужные стороны.
      tshirtItems: {
        select: { id: true, clientItem: true, printLocation: true },
      },
    },
  },
} satisfies Prisma.PrintApprovalInclude;

import { displayOrderNumber } from '../order-photo/order-number';
import { stickerCode } from '../marketplace/ozon/ozon-article';
import { decodeOriginalName } from '../utils/original-name';
import { printInsteadOfArticle } from '../order-photo/tshirt-template';

/**
 * Для кого лист. Отличаются они только примечанием: исполнителю оно нужно,
 * клиенту — нет.
 */
export type SheetReader = 'client' | 'partner';

@Injectable()
export class ApprovalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: ApprovalStorageService,
    private readonly render: ApprovalRenderService,
    private readonly mockups: MockupService,
  ) {}

  /** Версии согласования по заказу, свежие сверху. */
  async list(orderId: string) {
    const rows = await this.prisma.printApproval.findMany({
      where: { orderId },
      orderBy: { version: 'desc' },
      include: approvalInclude,
    });
    return rows.map((row) => this.toView(row));
  }

  async get(id: string) {
    return this.toView(await this.load(id));
  }

  /**
   * Новый макет. Позицию заказа выбирает система, а не человек.
   *
   * Заказали S, M и L — нужно три макета, и каждый относится к своей
   * позиции. Раньше цвет и размер приходили из браузера, где их брали из
   * первой позиции заказа: в заказе на три размера все три листа выходили
   * одного размера, и печатник этого не видел.
   *
   * Поэтому: назвали позицию — берём её, не назвали — следующую, у которой
   * макета ещё нет. Размер и цвет — из позиции.
   */
  async create(dto: DtoCreateApproval, userId: string | null) {
    const order = await this.prisma.orderPhoto.findUnique({
      where: { id: dto.orderId },
      select: {
        id: true,
        tshirtItems: {
          select: { id: true, color: true, size: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!order) throw new NotFoundException('Заказ не найден');

    const last = await this.prisma.printApproval.findFirst({
      where: { orderId: dto.orderId },
      orderBy: { version: 'desc' },
      select: { version: true },
    });

    const position = await this.resolvePosition(dto, order.tshirtItems);
    // Цвет — именем заготовки: сайт раньше писал «Чёрная», а не «Чёрный».
    const color = position?.color ?? dto.shirtColor;
    const shirtColor = color && tshirtColorLabel(color);
    const shirtSize = position?.size ?? dto.shirtSize;
    if (!shirtColor || !shirtSize) {
      /*
       * Позиций футболок в заказе нет — так выглядит печать на изделии
       * клиента: позиция свободная, размер и цвет знает только человек.
       * Тогда они приходят из запроса, и без них собирать нечего.
       */
      throw new BadRequestException(
        'В заказе нет позиции футболки — укажите цвет и размер',
      );
    }

    let sides: ApprovalSides = {};
    let comment: string | null = null;
    if (dto.copyFromId) {
      // Примечание едет вместе с раскладкой: новая версия — тот же заказ,
      // и просьба к исполнителю никуда не делась.
      ({ sides, comment } = await this.copyVersion(
        dto.copyFromId,
        dto.orderId,
      ));
    }
    sides = await this.syncTemplates(sides, shirtColor);

    const created = await this.prisma.printApproval.create({
      data: {
        orderId: dto.orderId,
        itemId: position?.id ?? null,
        version: (last?.version ?? 0) + 1,
        shirtColor,
        shirtSize,
        comment,
        sides: sides as unknown as Prisma.InputJsonObject,
        createdById: userId,
      },
      include: approvalInclude,
    });
    return this.toView(created);
  }

  /**
   * Какой позиции принадлежит новый макет.
   *
   * Порядок важен: названная позиция, затем позиция той версии, с которой
   * копируем (новая версия — про тот же размер, что и прошлая), затем
   * первая позиция без макета. Макеты есть у всех — берём первую: значит
   * делают ещё одну версию, и выбор позиции всё равно за человеком.
   */
  private async resolvePosition(
    dto: DtoCreateApproval,
    positions: { id: string; color: string; size: EnumTshirtSize }[],
  ) {
    if (positions.length === 0) return null;
    const byId = (id: string | null | undefined) =>
      positions.find((item) => item.id === id);

    if (dto.itemId) {
      const chosen = byId(dto.itemId);
      if (!chosen) {
        throw new BadRequestException('Позиция не принадлежит этому заказу');
      }
      return chosen;
    }

    if (dto.copyFromId) {
      const source = await this.prisma.printApproval.findUnique({
        where: { id: dto.copyFromId },
        select: { itemId: true },
      });
      const inherited = byId(source?.itemId);
      if (inherited) return inherited;
    }

    const covered = new Set(
      (
        await this.prisma.printApproval.findMany({
          where: { orderId: dto.orderId, itemId: { not: null } },
          select: { itemId: true },
        })
      ).map((row) => row.itemId),
    );
    return positions.find((item) => !covered.has(item.id)) ?? positions[0];
  }

  /**
   * Сохранение черновика. Вызывается автосохранением после каждого движения
   * принта, поэтому пишет ровно то, что пришло, и ничего не пересчитывает,
   * кроме привязки к шаблону при смене цвета футболки.
   */
  async update(id: string, dto: DtoUpdateApproval) {
    const approval = await this.load(id);
    const data: Prisma.PrintApprovalUpdateInput = {};

    if (dto.comment !== undefined) data.comment = dto.comment || null;
    /*
     * Размер привязанного макета берётся из позиции и руками не меняется:
     * он и указывает, какой из заказанных футболок этот лист. Правка в
     * редакторе оставила бы одну позицию без макета, а другую с двумя — и
     * отправка исполнителю открылась бы по ошибке.
     *
     * Чужой размер не отвергаем, а оставляем без внимания: редактор
     * сохраняется сам после каждого движения принта, и отказ здесь стоил
     * бы потерянной работы над макетом.
     */
    if (dto.shirtSize !== undefined && !approval.itemId) {
      data.shirtSize = dto.shirtSize;
    }
    if (dto.status !== undefined) data.status = dto.status;

    const color = dto.shirtColor ?? approval.shirtColor;
    if (dto.shirtColor !== undefined) data.shirtColor = dto.shirtColor;

    if (dto.sides !== undefined || dto.shirtColor !== undefined) {
      const base = dto.sides
        ? parseSides(dto.sides)
        : parseSides(approval.sides);
      const synced = await this.syncTemplates(base, color);
      data.sides = synced as unknown as Prisma.InputJsonObject;
    }

    const updated = await this.prisma.printApproval.update({
      where: { id },
      data,
      include: approvalInclude,
    });
    return this.toView(updated);
  }

  /** Загрузка принта на сторону. Прошлый файл этой стороны удаляется. */
  /**
   * Загрузка принта. `declared` — настоящий размер макета, присланный
   * браузером: PDF он разбирает у себя и знает размер страницы точнее,
   * чем мы по уже растрированной картинке.
   */
  async uploadPrint(
    id: string,
    side: EnumApprovalSide,
    file: UploadedImage,
    declared?: { widthMm?: number; heightMm?: number },
  ) {
    const approval = await this.load(id);
    const sides = parseSides(approval.sides);
    const template = await this.mockups.findByColorAndSide(
      approval.shirtColor,
      side,
    );
    if (!template) {
      throw new BadRequestException(
        `Нет шаблона мокапа для футболки «${approval.shirtColor}» (${side === 'FRONT' ? 'лицевая' : 'спина'})`,
      );
    }

    const saved = await this.storage.savePrint(file);
    await this.storage.removePrint(sides[side]?.printFile);

    const previous = sides[side];
    // Пропорции берём от исходника: подставить произвольную высоту значило бы
    // растянуть принт по одной оси — ровно то, чего делать нельзя.
    const ratio = saved.sourceHeight / saved.sourceWidth;

    /*
     * Настоящий размер макета.
     *
     * Он приходит из самого файла и дальше не меняется: в печать уходит
     * ровно то, что прикрепили. Подгонка принта на мокапе — это раскладка
     * «на глаз», к сантиметрам отпечатка она отношения не имеет, и трогать
     * их не должна.
     *
     * По старшинству: что сказал браузер (он разобрал PDF у себя), потом
     * что сказал файл на сервере, потом прежний размер этой стороны, и
     * только в последнюю очередь умолчание — его и правят руками.
     */
    const real = realPrintSize(declared, saved, previous, ratio);

    /*
     * Куда принт ляжет на фотографии.
     *
     * Перезалили исправленный файл тех же пропорций — остаётся там, куда его
     * поставили руками. Новый файл или другие пропорции — на всю ширину зоны:
     * со старой высотой такой принт вышел бы сплющенным.
     */
    const kept =
      previous?.viewWidth &&
      previous.viewHeight &&
      previous.printWidthPx > 0 &&
      Math.abs(previous.printHeightPx / previous.printWidthPx / ratio - 1) <
        0.01
        ? previous
        : null;
    const place =
      kept ??
      fullWidthPlacement(saved.sourceWidth, saved.sourceHeight, template);

    const next: ApprovalSideState = {
      templateKey: template.key,
      printFile: saved.filename,
      printOriginalName: file.originalname
        ? decodeOriginalName(file.originalname)
        : null,
      printWidthPx: saved.sourceWidth,
      printHeightPx: saved.sourceHeight,
      widthMm: real.widthMm,
      heightMm: real.heightMm,
      viewWidth: place.viewWidth,
      viewHeight: place.viewHeight,
      lockRatio: previous?.lockRatio ?? true,
      x: place.x,
      y: place.y,
      rotation: kept?.rotation ?? 0,
    };

    return this.saveSides(id, { ...sides, [side]: next });
  }

  /** Убирает принт со стороны вместе с файлом. */
  async removePrint(id: string, side: EnumApprovalSide) {
    const approval = await this.load(id);
    const sides = parseSides(approval.sides);
    await this.storage.removePrint(sides[side]?.printFile);
    const next = { ...sides };
    delete next[side];
    return this.saveSides(id, next);
  }

  /**
   * Печать на другой стороне: спина ↔ перед.
   *
   * Сторона живёт в заказе — по ней собирается лист и её же читает
   * исполнитель, — поэтому меняем её там, а не прячем второй выбор в листе.
   * Уже загруженный принт переезжает вместе со стороной: раньше сторону
   * правили в позиции, и макет приходилось грузить и раскладывать заново.
   *
   * Печать с двух сторон, на рукаве или по ТЗ сюда не относится: там
   * «другой стороны» нет, и такой заказ правят в позиции.
   */
  async switchSide(id: string, side: EnumApprovalSide) {
    const approval = await this.load(id);
    const item = approval.order.tshirtItems.find(
      (position) => position.id === approval.itemId,
    );
    if (!item || !isSingleSide(item.printLocation)) {
      throw new BadRequestException(
        'Сторону этого заказа меняют в позиции: «Место печати»',
      );
    }

    const other: EnumApprovalSide = side === 'FRONT' ? 'BACK' : 'FRONT';
    const moved = { ...parseSides(approval.sides) };
    if (!moved[side]?.printFile && moved[other]?.printFile) {
      if (!(await this.mockups.findByColorAndSide(approval.shirtColor, side))) {
        throw new BadRequestException(
          `Нет шаблона мокапа для футболки «${approval.shirtColor}» (${SIDE_NAME[side]})`,
        );
      }
      moved[side] = moved[other];
      delete moved[other];
    }
    const sides = await this.syncTemplates(moved, approval.shirtColor);

    // Заказ и лист меняются вместе: иначе лист требовал бы одну сторону,
    // а принт лежал бы на другой.
    await this.prisma.$transaction([
      this.prisma.itemTshirt.update({
        where: { id: item.id },
        data: { printLocation: side },
      }),
      this.prisma.printApproval.update({
        where: { id },
        data: { sides: sides as unknown as Prisma.InputJsonObject },
      }),
    ]);
    return this.get(id);
  }

  async readPrint(id: string, side: EnumApprovalSide): Promise<Buffer> {
    const approval = await this.load(id);
    const file = parseSides(approval.sides)[side]?.printFile;
    if (!file) throw new NotFoundException('Принт отсутствует');
    return this.storage.readPrint(file);
  }

  /**
   * Предпросмотр листа: рисуем, но никуда не сохраняем. Без примечания лист
   * один на всех, и читатель разницы не увидит.
   */
  async preview(id: string, reader: SheetReader = 'client'): Promise<Buffer> {
    const approval = await this.load(id);
    const input = await this.buildRenderInput(approval);
    return this.render.renderSheet(
      reader === 'partner' ? { ...input, note: approval.comment } : input,
    );
  }

  /**
   * Кнопка «Готово»: проверяем данные, рисуем лист, кладём его в заказ.
   * Версию не меняем — файл принадлежит той версии, из которой сделан.
   *
   * С примечанием листов два: клиенту чистый, исполнителю — с красной
   * рамкой над принтом. Рисуются вместе, чтобы макет в них не разошёлся.
   */
  async finalize(id: string) {
    const approval = await this.load(id);
    const input = await this.buildRenderInput(approval);
    const note = approval.comment?.trim();
    const png = await this.render.renderSheet(input);
    const partnerPng = note
      ? await this.render.renderSheet({ ...input, note })
      : null;
    // Immutable filename: a concurrent send must never read a half-written or
    // replaced sheet. Old sheets are removed once the new reference is saved.
    const filename = await this.storage.saveSheet(
      randomUUID(),
      approval.version,
      png,
    );
    const partnerFile = partnerPng
      ? await this.storage.saveSheet(randomUUID(), approval.version, partnerPng)
      : null;

    const finalizedAt = new Date();
    const updated = await this.prisma.printApproval
      .update({
        where: { id, updatedAt: approval.updatedAt },
        data: {
          previewFile: filename,
          partnerFile,
          finalizedAt,
          updatedAt: finalizedAt,
          status: approval.status === 'DRAFT' ? 'READY' : approval.status,
        },
        include: approvalInclude,
      })
      .catch(async (error: unknown) => {
        await this.storage.removeSheet(filename);
        await this.storage.removeSheet(partnerFile);
        if (
          typeof error === 'object' &&
          error &&
          'code' in error &&
          error.code === 'P2025'
        ) {
          throw new ConflictException(
            'Макет изменился во время формирования. Нажмите «Готово» ещё раз',
          );
        }
        throw error;
      });
    if (approval.previewFile !== filename)
      await this.storage.removeSheet(approval.previewFile);
    await this.storage.removeSheet(approval.partnerFile);
    return this.toView(updated);
  }

  async readSheet(
    id: string,
    reader: SheetReader = 'client',
  ): Promise<{ buffer: Buffer; filename: string }> {
    const approval = await this.load(id);
    if (!approval.previewFile) {
      throw new NotFoundException('Файл ещё не сформирован — нажмите «Готово»');
    }
    const order = await this.prisma.orderPhoto.findUnique({
      where: { id: approval.orderId },
      select: { numberOrder: true, marketplaceOrderNumber: true },
    });
    // Примечания нет — отдельного листа для исполнителя тоже: он тот же.
    const partnerFile = reader === 'partner' ? approval.partnerFile : null;
    // Файл называется тем же номером, что и лист: у заказа с площадки его
    // ищут по номеру кабинета, а не по внутреннему. Лист с примечанием
    // назван иначе, чтобы в «Загрузках» его не спутали с клиентским.
    return {
      buffer: await this.storage.readSheet(partnerFile ?? approval.previewFile),
      filename: `${partnerFile ? 'Исполнителю' : 'Согласование'}_${order ? displayOrderNumber(order) : approval.orderId}_v${approval.version}.png`,
    };
  }

  async remove(id: string) {
    const approval = await this.load(id);
    if (
      approval.telegramDelivery &&
      ['PENDING', 'SENDING', 'UNKNOWN'].includes(
        approval.telegramDelivery.status,
      )
    ) {
      throw new BadRequestException(
        'Макет отправляется или результат отправки не подтверждён. Сначала проверьте переписку ' +
          (approval.telegramDelivery.channel === 'OZON'
            ? 'с покупателем в кабинете Ozon'
            : 'в Telegram'),
      );
    }
    for (const { state } of filledSides(parseSides(approval.sides))) {
      await this.storage.removePrint(state.printFile);
    }
    await this.storage.removeSheet(approval.previewFile);
    await this.storage.removeSheet(approval.partnerFile);
    await this.prisma.printApproval.delete({ where: { id } });
    return { ok: true };
  }

  // ── внутреннее ──────────────────────────────────────────────

  private async load(id: string) {
    const approval = await this.prisma.printApproval.findUnique({
      where: { id },
      include: approvalInclude,
    });
    if (!approval) throw new NotFoundException('Согласование не найдено');
    return approval;
  }

  private async saveSides(id: string, sides: ApprovalSides) {
    const updated = await this.prisma.printApproval.update({
      where: { id },
      data: { sides: sides as unknown as Prisma.InputJsonObject },
      include: approvalInclude,
    });
    return this.toView(updated);
  }

  /**
   * Держит привязку сторон к шаблонам в согласии с выбранным цветом футболки.
   * Сотрудник переключил чёрную на белую — принты должны переехать на белый
   * мокап сами, без повторной загрузки.
   */
  private async syncTemplates(
    sides: ApprovalSides,
    color: string,
  ): Promise<ApprovalSides> {
    const result: ApprovalSides = {};
    for (const side of ['FRONT', 'BACK'] as EnumApprovalSide[]) {
      const state = sides[side];
      if (!state) continue;
      const template = await this.mockups.findByColorAndSide(color, side);
      result[side] = template ? { ...state, templateKey: template.key } : state;
    }
    return result;
  }

  /** Прошлая версия: стороны с независимыми копиями файлов и примечание. */
  private async copyVersion(
    sourceId: string,
    orderId: string,
  ): Promise<{ sides: ApprovalSides; comment: string | null }> {
    const source = await this.prisma.printApproval.findUnique({
      where: { id: sourceId },
      select: { orderId: true, sides: true, comment: true },
    });
    if (!source || source.orderId !== orderId) {
      throw new BadRequestException(
        'Версия, с которой копируем, не принадлежит этому заказу',
      );
    }
    const sides = parseSides(source.sides);
    const result: ApprovalSides = {};
    for (const { side, state } of filledSides(sides)) {
      result[side] = {
        ...state,
        printFile: await this.storage.copyPrint(state.printFile),
      };
    }
    return { sides: result, comment: source.comment };
  }

  /**
   * Собирает данные для отрисовки и по дороге проверяет всё, что должно быть
   * заполнено. Сообщения намеренно человеческие: их видит менеджер, а не
   * разработчик.
   */
  private async buildRenderInput(approval: {
    id: string;
    orderId: string;
    version: number;
    shirtColor: string;
    shirtSize: EnumTshirtSize;
    itemId: string | null;
    sides: unknown;
  }) {
    const sides = parseSides(approval.sides);
    const allFilled = filledSides(sides);
    if (allFilled.length === 0) {
      throw new BadRequestException(
        'Принт отсутствует — загрузите файл хотя бы на одну сторону',
      );
    }

    const order = await this.prisma.orderPhoto.findUnique({
      where: { id: approval.orderId },
      select: {
        numberOrder: true,
        marketplaceOrderNumber: true,
        marketplacePostingNumber: true,
        isMarketplacePrint: true,
        // Печать на изделии заказчика — свободная позиция с этим признаком.
        items: { select: { printOnClientItem: true, formatPaper: true } },
        tshirtItems: {
          select: {
            id: true,
            clientItem: true,
            color: true,
            size: true,
            marketplaceArticle: true,
            template: true,
            // Сторона печати из заказа: по ней собирается лист.
            printLocation: true,
          },
        },
      },
    });
    if (!order) throw new NotFoundException('Заказ не найден');
    const clientItem =
      order.items.some((i) => isClientItemPosition(i)) ||
      order.tshirtItems.some((i) => i.clientItem);

    /*
     * Лист собирается строго по заказу.
     *
     * Сторону печати выбирают при оформлении, и она там единственная правда.
     * Раньше лист про неё не знал: оператор раскладывал макет по памяти, и
     * забытая спина у двусторонней печати уходила в производство — ошибка
     * всплывала на готовой футболке, когда переделывать уже дорого.
     *
     * Поэтому: незаполненная обязательная сторона не даёт сформировать лист,
     * а сторона, которой в заказе нет, на лист не попадает — даже если её
     * успели загрузить. Иначе печатник увидел бы лишний принт и напечатал
     * его.
     */
    const required = requiredApprovalSides(
      sheetPrintLocations(approval.itemId, order.tshirtItems),
    );
    const missing = missingSides(
      required,
      allFilled.map((f) => f.side),
    );
    if (missing.length > 0) {
      throw new BadRequestException(
        `По заказу печать здесь: ${missing.join(', ')} — принт не загружен. Загрузите его, иначе лист уйдёт неполным.`,
      );
    }
    const filled = required.strict
      ? allFilled.filter((f) => required.sides.includes(f.side))
      : allFilled;

    const templates = await this.prisma.mockupTemplate.findMany({
      where: { key: { in: filled.map((f) => f.state.templateKey) } },
    });

    const renderSides: RenderSideInput[] = [];
    for (const { side, state } of filled) {
      const template = templates.find((t) => t.key === state.templateKey);
      if (!template) {
        throw new BadRequestException(
          `Шаблон мокапа «${state.templateKey}» не найден — проверьте настройки`,
        );
      }
      if (!isCalibrated(template)) {
        throw new BadRequestException(
          `Шаблон «${template.title}» не готов: загрузите фотографию и задайте зону печати в настройках`,
        );
      }
      if (state.widthMm <= 0 || state.heightMm <= 0) {
        throw new BadRequestException('Не указан физический размер принта');
      }
      renderSides.push({ side, state, template });
    }

    // Перед всегда первый: клиент смотрит лист сверху вниз и слева направо.
    renderSides.sort((a, b) =>
      a.side === 'FRONT' ? -1 : b.side === 'FRONT' ? 1 : 0,
    );

    // Футболка, к которой относится лист. У листов, заведённых до привязки
    // к позиции, узнаём её по цвету и размеру; одна позиция — она и есть.
    const own =
      order.tshirtItems.find((item) => item.id === approval.itemId) ??
      order.tshirtItems.find(
        (item) =>
          tshirtColorKey(item.color) === tshirtColorKey(approval.shirtColor) &&
          item.size === approval.shirtSize,
      ) ??
      (order.tshirtItems.length === 1 ? order.tshirtItems[0] : undefined);

    return {
      // Лист уходит покупателю: заказ с площадки подписывается её номером.
      numberOrder: displayOrderNumber(order),
      // Хвост стикера — у заказов с площадки. Печатник кладёт по нему
      // готовую футболку к нужной посылке.
      sticker: stickerCode(order.marketplacePostingNumber),
      marketplace: order.isMarketplacePrint,
      article: own?.marketplaceArticle ?? null,
      print: own ? printInsteadOfArticle(own) : null,
      version: approval.version,
      shirtColor: approval.shirtColor,
      shirtSizeLabel: tshirtSizeLabel(approval.shirtSize),
      clientItem,
      date: new Date(),
      sides: renderSides,
    };
  }

  /**
   * Вид согласования наружу: стороны разобраны, плюс признак «файл устарел».
   * Он считается из дат, а не хранится колонкой: любая правка обновляет
   * updatedAt, и этого достаточно, чтобы понять — картинка уже не та.
   */
  private toView<
    T extends {
      sides: unknown;
      updatedAt: Date;
      finalizedAt: Date | null;
      itemId?: string | null;
      order: {
        items: { printOnClientItem: boolean; formatPaper?: string | null }[];
        tshirtItems: {
          id?: string;
          clientItem: boolean;
          printLocation: string;
        }[];
      };
    },
  >(approval: T) {
    const { order, ...view } = approval;
    const required = requiredApprovalSides(
      sheetPrintLocations(approval.itemId, order.tshirtItems),
    );
    const own = order.tshirtItems.find(
      (item) => item.id !== undefined && item.id === approval.itemId,
    );
    return {
      ...view,
      clientItem:
        order.items.some((item) => isClientItemPosition(item)) ||
        order.tshirtItems.some((item) => item.clientItem),
      // Стороны из заказа: интерфейс показывает их и не даёт отправить лист,
      // пока обязательная сторона пустая. Правило одно и то же здесь и на
      // отправке — считается в approval-sides.ts.
      requiredSides: required.sides,
      strictSides: required.strict,
      // Можно ли переставить печать на другую сторону прямо в листе.
      canSwitchSide: own !== undefined && isSingleSide(own.printLocation),
      sides: parseSides(approval.sides),
      fileOutdated: Boolean(
        approval.finalizedAt &&
        approval.updatedAt.getTime() > approval.finalizedAt.getTime(),
      ),
    };
  }
}

/** Печать ровно на одной стороне — только её и можно переставить. */
function isSingleSide(location: string): location is EnumApprovalSide {
  return location === 'FRONT' || location === 'BACK';
}
