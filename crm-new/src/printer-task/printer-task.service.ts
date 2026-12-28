import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { Prisma } from 'src/generated/prisma/client';
import { PrismaService } from 'src/prisma/prisma.service';
import { TelegramService } from 'src/telegram/telegram.service';
import {
  GREETING_STATUSES,
  type GreetingStatus,
} from 'src/order-photo/client-greeting';
import { beforeContractor } from 'src/order-photo/canvas-flow';
import { OrderPhotoService } from 'src/order-photo/order-photo.service';
import { EnumRole, EnumStatus } from 'src/generated/prisma/enums';
import {
  contractorDetails,
  contractorPatch,
  restFromClient,
  type ContractorDetails,
} from './contractor-details';
import { folderLine } from './canvas-folder';
import { CanvasFolderService } from './canvas-folder.service';
import { ContractorChatService } from './contractor-chat.service';
import { buildPrinterTaskText } from './printer-task-text';
import { decodeOriginalName } from '../utils/original-name';

/**
 * Задание подрядчику по холстам (10.12.2026). Только для заказов холстов:
 * фото печатаем сами, футболки уходят партнёру своим ТЗ.
 *
 * Как это идёт:
 *  1. Владелец открывает окно в карточке: CRM предлагает текст задания.
 *  2. «Отправить» — создаётся черновик с текстом, файлы грузятся по одному
 *     (каждый своим запросом: nginx пропускает до 30 МБ за раз, а заказ
 *     на 70 полароидов весит больше).
 *  3. Черновик ставится в очередь, и заказ сразу становится «У подрядчика»
 *     (решение владельца, 19.12.2026); greeter забирает задание и отправляет с
 *     живого аккаунта в личку подрядчика: сначала текст, следом файлы
 *     документами — без сжатия Telegram, иначе печатать будет нечего.
 *     С 23.12.2026 вместо файлов обычно уходит ссылка на папку заказа
 *     в «4холсты» на Яндекс.Диске (canvas-folder.ts): макеты холстов
 *     тяжёлые. Файлы руками остались запасным путём.
 *     С 24.12.2026 есть и второй путь — бот шлёт заказ в беседу с
 *     подрядчиком (channel chat/test): там под заказом кнопки, а ответы
 *     подрядчика сами ложатся в CRM (contractor-chat.service.ts).
 *  4. Итог возвращается сюда; файлы после удачной отправки стираем —
 *     у подрядчика они уже есть, а диск сервера не резиновый.
 */

/** Подрядчик по умолчанию; поменять — переменной окружения. */
const DEFAULT_RECIPIENT = 'daoartshop';
/** Через сколько повторять, если Telegram попросил подождать. */
const FLOOD_RETRY_MS = 30 * 60 * 1000;
export const PRINTER_FILE_MAX_BYTES = 30 * 1024 * 1024;
const MAX_FILES = 300;
/**
 * Черновик, который так и не ушёл в очередь (закрыли вкладку посреди
 * загрузки, упала сеть), через столько считается брошенным: его файлы
 * лежат на диске и никому уже не нужны.
 */
export const DRAFT_TTL_MS = 6 * 60 * 60 * 1000;

/**
 * Куда уходит задание: в личку подрядчику через greeter, ботом в рабочую
 * беседу или ботом в беседу для проверки.
 */
export type PrinterTaskChannel = 'direct' | 'chat' | 'test';
/** Бот не довёл отправку файлов до конца (перезапуск сервера). */
const SENDING_TTL_MS = 30 * 60 * 1000;

export interface PrinterTaskFile {
  stored: string;
  name: string;
  size: number;
}

export interface PrinterTaskView {
  id: string;
  createdAt: Date;
  recipient: string;
  channel: string;
  status: string;
  sentAt: Date | null;
  fileCount: number;
  folderUrl: string | null;
  text: string;
}

export const PRINTER_TASK_STATUSES = GREETING_STATUSES;

function filesOf(value: unknown): PrinterTaskFile[] {
  return Array.isArray(value) ? (value as PrinterTaskFile[]) : [];
}

/** Имя файла без путей и управляющих символов — таким его и увидит подрядчик. */
function cleanName(name: string): string {
  const base = path.basename(decodeOriginalName(name));
  const safe = Array.from(base, (ch) =>
    ch.charCodeAt(0) < 32 || ch === '/' || ch === '\\' ? '_' : ch,
  ).join('');
  return safe.slice(0, 180) || 'file';
}

@Injectable()
export class PrinterTaskService {
  private readonly logger = new Logger(PrinterTaskService.name);
  private readonly recipient: string;
  private readonly dir: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly telegram: TelegramService,
    private readonly orders: OrderPhotoService,
    private readonly folders: CanvasFolderService,
    config: ConfigService,
    private readonly chat: ContractorChatService,
  ) {
    this.recipient = (
      config.get<string>('PRINTER_TELEGRAM_USERNAME') ?? DEFAULT_RECIPIENT
    )
      .trim()
      .replace(/^@/, '');
    const upload =
      config.get<string>('UPLOAD_DIR') || path.join(process.cwd(), 'uploads');
    this.dir = path.resolve(upload, 'printer-tasks');
  }

  /** Что показать в карточке: предложенный текст и прошлые отправки. */
  async overview(orderId: string) {
    const order = await this.prisma.orderPhoto.findUnique({
      where: { id: orderId },
      select: {
        numberOrder: true,
        isUrgent: true,
        deliveryMethod: true,
        deliveryMkadKm: true,
        status: true,
        totalOrder: true,
        prepaidAmount: true,
        prepayAsked: true,
        recipientName: true,
        recipientPhone: true,
        recipientAddress: true,
        deliveryWish: true,
        contractorCollect: true,
        note: true,
        urlCommunication: true,
        canvasItems: {
          select: {
            formatCanvas: true,
            material: true,
            quantity: true,
            varnish: true,
            varnishMatte: true,
            frame: true,
          },
          orderBy: { createdAt: 'asc' },
        },
        printerTasks: { orderBy: { createdAt: 'desc' }, take: 10 },
      },
    });
    if (!order) throw new NotFoundException('Заказ не найден');
    return {
      recipient: this.recipient,
      deliveryMethod: order.deliveryMethod,
      deliveryMkadKm: order.deliveryMkadKm,
      beforeContractor: beforeContractor(order.status),
      draftText: buildPrinterTaskText(order),
      details: contractorDetails(order),
      totalOrder: order.totalOrder,
      prepaidAmount: order.prepaidAmount,
      prepayAsked: order.prepayAsked,
      contractorCollect: order.contractorCollect,
      // Позиции или доставку поменяли после отправки — сохранённая сумма
      // устарела: окно и карточка покажут, сколько выходит теперь.
      rest: restFromClient(order),
      // Проверка — не отправка: по ней нельзя решить, что заказ у подрядчика.
      tasks: order.printerTasks
        .filter((t) => t.status !== 'draft' && t.channel !== 'test')
        .map((t) => this.view(t)),
      chats: await this.chat.chats(),
      deal: await this.chat.dealView(orderId),
    };
  }

  /** Папка заказа на Диске — для карточки и окна. */
  async folder(orderId: string) {
    return this.folders.find(await this.numberOf(orderId));
  }

  /** Ссылка на папку — чтобы отправить задание руками. */
  async folderLink(orderId: string) {
    const url = await this.folders.link(await this.numberOf(orderId));
    return { url, line: folderLine(url) };
  }

  private async numberOf(orderId: string): Promise<string> {
    const order = await this.prisma.orderPhoto.findUnique({
      where: { id: orderId },
      select: { numberOrder: true, productCategory: true },
    });
    if (!order) throw new NotFoundException('Заказ не найден');
    if (order.productCategory !== 'CANVAS') {
      throw new BadRequestException('Папка на Диске есть только у холстов');
    }
    return order.numberOrder;
  }

  async createDraft(
    orderId: string,
    text: string,
    details?: Partial<ContractorDetails>,
    withFolder = false,
    channel: PrinterTaskChannel = 'direct',
  ) {
    let clean = (text ?? '').trim();
    if (!clean) throw new BadRequestException('Пустой текст задания');
    if (clean.length > 3500) {
      throw new BadRequestException('Текст длиннее 3500 знаков');
    }
    const order = await this.prisma.orderPhoto.findUnique({
      where: { id: orderId },
      select: { id: true, numberOrder: true, productCategory: true },
    });
    if (!order) throw new NotFoundException('Заказ не найден');
    // Подрядчик делает только холсты: задание по фото или футболке ему
    // пришло бы по ошибке.
    if (order.productCategory !== 'CANVAS') {
      throw new BadRequestException(
        'Задание подрядчику отправляется только по заказам холстов',
      );
    }
    const chat =
      channel === 'direct'
        ? null
        : await this.chat.chatFor(channel === 'test' ? 'TEST' : 'LIVE');
    // Ссылка — раньше всего остального: папка не та или пустая — в заказе
    // ничего не меняем и подрядчику не пишем.
    const folderUrl = withFolder
      ? await this.folders.link(order.numberOrder)
      : null;
    if (folderUrl) clean = `${clean}\n\n${folderLine(folderUrl)}`;
    await this.dropStaleDrafts();
    // Поля окна остаются в заказе: повторная отправка и сообщение клиенту
    // о готовности берут их отсюда. Проверка заказ не трогает.
    if (details && channel !== 'test') {
      await this.prisma.orderPhoto.update({
        where: { id: orderId },
        data: contractorPatch(details),
      });
    }
    const task = await this.prisma.printerTask.create({
      data: {
        orderId,
        recipient: chat ? chat.title : this.recipient,
        text: clean,
        folderUrl,
        ...(chat ? { channel } : {}),
        ...(channel === 'test' ? { collect: details?.collect ?? 0 } : {}),
      },
    });
    return { id: task.id };
  }

  /** Брошенные черновики — вместе с файлами. Уборка не мешает новой отправке. */
  private async dropStaleDrafts() {
    try {
      const stale = await this.prisma.printerTask.findMany({
        where: {
          status: 'draft',
          createdAt: { lt: new Date(Date.now() - DRAFT_TTL_MS) },
        },
        select: { id: true },
      });
      if (stale.length === 0) return;
      for (const t of stale) {
        await fs
          .rm(path.join(this.dir, t.id), { recursive: true, force: true })
          .catch(() => undefined);
      }
      await this.prisma.printerTask.deleteMany({
        where: { id: { in: stale.map((t) => t.id) }, status: 'draft' },
      });
      await this.prisma.printerTask.updateMany({
        where: {
          status: 'sending',
          updatedAt: { lt: new Date(Date.now() - SENDING_TTL_MS) },
        },
        data: { status: 'error' },
      });
    } catch (error) {
      this.logger.warn(
        `Не удалось убрать брошенные черновики: ${(error as Error).message}`,
      );
    }
  }

  async addFile(taskId: string, file: Express.Multer.File) {
    const task = await this.prisma.printerTask.findUnique({
      where: { id: taskId },
    });
    if (!task) throw new NotFoundException('Задание не найдено');
    if (task.status !== 'draft') {
      throw new BadRequestException('Задание уже отправлено');
    }
    const files = filesOf(task.files);
    if (files.length >= MAX_FILES) {
      throw new BadRequestException(`Не больше ${MAX_FILES} файлов`);
    }
    const name = cleanName(file.originalname);
    // Telegram пустой файл не примет, а текст к тому моменту уже уйдёт.
    if (!file.buffer?.length) {
      throw new BadRequestException(
        `Файл «${name}» пустой (0 байт). Откройте его на компьютере и сохраните заново.`,
      );
    }
    const stored = `${String(files.length + 1).padStart(3, '0')}${path.extname(name).toLowerCase().slice(0, 10)}`;
    const folder = path.join(this.dir, taskId);
    await fs.mkdir(folder, { recursive: true });
    await fs.writeFile(path.join(folder, stored), file.buffer);
    files.push({ stored, name, size: file.size });
    await this.prisma.printerTask.update({
      where: { id: taskId },
      data: { files: files as unknown as Prisma.InputJsonValue },
    });
    return { count: files.length };
  }

  /**
   * Всё загружено — отдаём greeter. Число файлов дописываем в текст сами.
   * Заказ в ту же минуту становится «У подрядчика»: отдельно переключать
   * статус владельцу не нужно.
   */
  async submit(taskId: string, user: { id: string; role: string }) {
    const task = await this.prisma.printerTask.findUnique({
      where: { id: taskId },
      include: { order: { select: { status: true } } },
    });
    if (!task) throw new NotFoundException('Задание не найдено');
    if (task.status !== 'draft') {
      throw new BadRequestException('Задание уже отправлено');
    }
    const count = filesOf(task.files).length;
    // Задание без макетов подрядчику бесполезно: печатать нечего.
    // Проверке они ни к чему.
    if (count === 0 && !task.folderUrl && task.channel !== 'test') {
      throw new BadRequestException(
        'Нет макетов: ни папки заказа на Яндекс.Диске, ни приложенных файлов.',
      );
    }
    const text =
      count > 0 && !/Файлы для печати/i.test(task.text)
        ? `${task.text}\nФайлы для печати: ${count} шт — ниже`
        : task.text;
    const viaBot = task.channel === 'chat' || task.channel === 'test';
    if (viaBot) {
      const chat = await this.chat.chatFor(
        task.channel === 'test' ? 'TEST' : 'LIVE',
      );
      // Не ушло — ошибка сразу человеку: статус и заказ прежние.
      await this.chat.send(task.orderId, text, chat, task.collect);
    }
    const updated = await this.prisma.printerTask.update({
      where: { id: taskId },
      data: viaBot
        ? count > 0
          ? { status: 'sending', text }
          : { status: 'sent', text, sentAt: new Date() }
        : { status: 'queued', text },
    });
    if (viaBot && count > 0) void this.sendFiles(taskId);
    if (task.channel === 'test') return this.view(updated);
    // Повторная отправка готового заказа назад его не возвращает.
    if (beforeContractor(task.order.status)) {
      try {
        await this.orders.updateStatusOrder(
          task.orderId,
          { status: EnumStatus.SENT },
          user.id,
          user.role,
          { automatic: true },
        );
      } catch (error) {
        // Задание уже в очереди: из-за статуса его не отменяем.
        this.logger.warn(
          `Задание ${taskId} в очереди, но статус не сменился: ${(error as Error).message}`,
        );
      }
    }
    return this.view(updated);
  }

  /** Макеты в беседу, пока человек уже закрыл окно. */
  private async sendFiles(taskId: string): Promise<void> {
    const task = await this.prisma.printerTask.findUnique({
      where: { id: taskId },
      include: { order: { select: { numberOrder: true } } },
    });
    if (!task) return;
    const failed: string[] = [];
    try {
      const chat = await this.chat.chatFor(
        task.channel === 'test' ? 'TEST' : 'LIVE',
      );
      for (const file of filesOf(task.files)) {
        const error = await this.chat.sendFile(chat, task.order.numberOrder, {
          name: file.name,
          body: await fs.readFile(path.join(this.dir, taskId, file.stored)),
        });
        if (error) failed.push(`${file.name}: ${error}`);
      }
    } catch (error) {
      failed.push((error as Error).message);
    }
    await this.prisma.printerTask.update({
      where: { id: taskId },
      data:
        failed.length > 0
          ? { status: 'error' }
          : { status: 'sent', sentAt: new Date() },
    });
    if (failed.length > 0) {
      const list = failed.slice(0, 5).join('\n').replace(/[<&>]/g, ' ');
      await this.telegram.sendToOwner(
        `⚠️ <b>Макеты подрядчику ушли не все</b>\n\nЗаказ: <code>${task.order.numberOrder}</code>\n${list}\n\nСам заказ в беседе есть. Пришлите туда эти файлы руками.`,
      );
      return;
    }
    await fs
      .rm(path.join(this.dir, taskId), { recursive: true, force: true })
      .catch(() => undefined);
  }

  // ── очередь greeter ────────────────────────────────────────────────

  async pending(limit: number) {
    const rows = await this.prisma.printerTask.findMany({
      where: {
        OR: [
          { status: 'queued' },
          {
            status: 'flood',
            updatedAt: { lte: new Date(Date.now() - FLOOD_RETRY_MS) },
          },
        ],
      },
      orderBy: { createdAt: 'asc' },
      take: Math.max(1, Math.min(limit, 5)),
      include: { order: { select: { numberOrder: true } } },
    });
    return rows.map((t) => ({
      id: t.id,
      numberOrder: t.order.numberOrder,
      username: t.recipient,
      text: t.text,
      files: filesOf(t.files).map((f, index) => ({
        index,
        name: f.name,
        size: f.size,
      })),
    }));
  }

  async filePath(taskId: string, index: number) {
    const task = await this.prisma.printerTask.findUnique({
      where: { id: taskId },
    });
    const file = task ? filesOf(task.files)[index] : undefined;
    if (!file) throw new NotFoundException('Файл не найден');
    return { full: path.join(this.dir, taskId, file.stored), name: file.name };
  }

  async mark(taskId: string, status: GreetingStatus) {
    const sent = status === 'sent';
    const task = await this.prisma.printerTask.update({
      where: { id: taskId },
      data: { status, ...(sent ? { sentAt: new Date() } : {}) },
      include: { order: { select: { numberOrder: true, status: true } } },
    });
    if (sent) {
      // Файлы уже у подрядчика; перепечатка — новое задание с новой загрузкой.
      await fs
        .rm(path.join(this.dir, taskId), { recursive: true, force: true })
        .catch(() => undefined);
      this.logger.log(
        `Заказ ${task.order.numberOrder}: задание ушло подрядчику по холстам @${task.recipient}`,
      );
      return;
    }
    if (status === 'flood') return; // повторим сами, человеку пока нечего делать
    const returned = await this.returnFromContractor(
      task.orderId,
      task.order.status,
    );
    try {
      await this.telegram.sendToOwner(
        [
          '⚠️ <b>Задание подрядчику по холстам не ушло</b>',
          '',
          `Заказ: <code>${task.order.numberOrder}</code>`,
          `Кому: @${task.recipient}`,
          `Причина: ${FAILURE_REASONS[status] ?? status}.`,
          ...(returned ? [`Статус вернули в «${returned}».`] : []),
          'Отправьте заново из карточки заказа или руками.',
        ].join('\n'),
      );
    } catch {
      /* уведомление — не повод терять отметку */
    }
  }

  /**
   * Задание не дошло — «У подрядчика» было бы неправдой. Возвращаем, если
   * раньше по этому заказу ничего не уходило и дальше он не продвинулся.
   * Отвечает, как назвать владельцу прежний этап; null — не возвращали.
   */
  private async returnFromContractor(
    orderId: string,
    status: string,
  ): Promise<string | null> {
    if (status !== EnumStatus.SENT) return null;
    const delivered = await this.prisma.printerTask.count({
      where: { orderId, status: 'sent', channel: { not: 'test' } },
    });
    if (delivered > 0) return null;
    try {
      const passed = await this.prisma.statusHistory.findFirst({
        where: { orderId, toStatus: EnumStatus.SENT },
        orderBy: { createdAt: 'desc' },
        select: { fromStatus: true },
      });
      const approval = passed?.fromStatus === EnumStatus.APPROVAL_SENT;
      await this.orders.updateStatusOrder(
        orderId,
        { status: approval ? EnumStatus.APPROVAL_SENT : EnumStatus.NEW },
        'system',
        EnumRole.ADMIN,
        { automatic: true },
      );
      return approval ? 'На согласовании' : 'Новый';
    } catch (error) {
      this.logger.warn(
        `Не удалось вернуть статус после отказа: ${(error as Error).message}`,
      );
      return null;
    }
  }

  private view(t: {
    id: string;
    createdAt: Date;
    recipient: string;
    channel: string;
    status: string;
    sentAt: Date | null;
    files: unknown;
    folderUrl: string | null;
    text: string;
  }): PrinterTaskView {
    return {
      id: t.id,
      createdAt: t.createdAt,
      recipient: t.recipient,
      channel: t.channel,
      status: t.status,
      sentAt: t.sentAt,
      fileCount: filesOf(t.files).length,
      folderUrl: t.folderUrl,
      text: t.text,
    };
  }
}

const FAILURE_REASONS: Record<string, string> = {
  not_found: 'такого ника в Telegram нет',
  privacy: 'аккаунт подрядчика не принимает сообщения от незнакомых',
  blocked: 'подрядчик заблокировал отправителя',
  error: 'Telegram отказал',
};
