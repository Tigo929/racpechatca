import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { EnumRole, EnumStatus } from 'src/generated/prisma/enums';
import type { ContractorChat, Prisma } from 'src/generated/prisma/client';
import { OrderPhotoService } from 'src/order-photo/order-photo.service';
import { beforeContractor } from 'src/order-photo/canvas-flow';
import { PrismaService } from 'src/prisma/prisma.service';
import { TelegramService } from 'src/telegram/telegram.service';
import {
  TelegramUpdateService,
  type TelegramCallback,
  type TelegramMembership,
  type TelegramMessage,
  type TelegramUser,
  type TgUpdate,
} from 'src/telegram/telegram-update.service';
import {
  BILL_CB,
  billRow,
  billText,
  billTotal,
  CHAT_CB,
  contractorHandsOver,
  DEAL_CB,
  dealKeyboard,
  dealText,
  dueFromClient,
  escapeHtml,
  isClosed,
  parseAmount,
  payKeyboard,
  readyForBill,
  rub,
  settle,
  shortNumber,
  withoutPaymentLine,
  type BillRow,
  type Keyboard,
  type PaidTo,
} from './contractor-chat-text';

/**
 * Беседа с подрядчиком по холстам (24.12.2026, просьба владельца).
 *
 * Бот шлёт туда заказ, подрядчик отмечает кнопками «Готов», «Доставлен» и
 * кто получил деньги. Всё сразу ложится в заказ: статус, сумма, расчёт с
 * подрядчиком. Правила — в contractor-chat-text.ts.
 *
 * Темы: «Заказы» — задания с кнопками, «Готовые работы» — фото, «Доставка» —
 * даты и места, «Расчёты» — живой итог, сколько платить подрядчику.
 *
 * Беседа для проверки (TEST) работает так же, но статусы заказов не меняет:
 * «Оплачен» обратно не вернуть, и проба на настоящем заказе закрыла бы его.
 */

export type ChatMode = 'LIVE' | 'TEST' | 'OFF';

const TICK_MS = 30_000;
/** Сколько держим сообщение в согласии с заказом. */
const ACTIVE_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

const ORDER_SELECT = {
  id: true,
  numberOrder: true,
  status: true,
  deliveryMethod: true,
  deliveryMkadKm: true,
  totalOrder: true,
  prepaidAmount: true,
  prepayAsked: true,
  contractorCollect: true,
  canvasItems: {
    select: {
      formatCanvas: true,
      sizeKey: true,
      quantity: true,
      contractorCostPosition: true,
    },
    orderBy: { createdAt: 'asc' },
  },
} as const;

const TOPICS = [
  {
    field: 'topicOrders',
    name: '📦 Заказы',
    intro:
      '📦 <b>Заказы</b>\nСюда бот присылает заказы. Сделали — нажмите под заказом «✅ Заказ готов», отвезли — «🚚 Заказ доставлен». Потом бот спросит, кто получил деньги: вы или Распечатка.',
  },
  {
    field: 'topicPhotos',
    name: '📸 Готовые работы',
    intro:
      '📸 <b>Готовые работы</b>\nФото готовых холстов. Бот напишет номер заказа — пришлите фото ответом на его сообщение.',
  },
  {
    field: 'topicDelivery',
    name: '🚚 Доставка: даты и места',
    intro:
      '🚚 <b>Доставка</b>\nНа какой день есть места, брони, адреса за МКАД и доплаты за километры.',
  },
  {
    field: 'topicMoney',
    name: '💰 Расчёты',
    intro:
      '💰 <b>Расчёты</b>\nСколько Распечатка должна за сданные холсты. Бот считает сам: холст + доставка − деньги, которые вы взяли с клиента.',
  },
] as const;

type DealWithOrder = Prisma.ContractorDealGetPayload<{
  include: { order: { select: typeof ORDER_SELECT } };
}>;

/** В проверке сумму берём из неё самой: в настоящий заказ её не пишем. */
function forReading(deal: DealWithOrder): DealWithOrder {
  return deal.test
    ? { ...deal, order: { ...deal.order, contractorCollect: deal.testCollect } }
    : deal;
}

@Injectable()
export class ContractorChatService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ContractorChatService.name);
  private readonly ownerChatId: string;
  /** Кто решает за Распечатку: владелец и рабочий аккаунт. */
  private readonly trusted: Set<string>;
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  /** Кнопки, сверка и правки из карточки — по одному, иначе бот скажет дважды. */
  private tail: Promise<unknown> = Promise.resolve();
  /** Альбом приходит отдельными сообщениями — помним, чей он. */
  private readonly albums = new Map<
    string,
    { first: number; count: number; orderId: string | null }
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly telegram: TelegramService,
    private readonly updates: TelegramUpdateService,
    private readonly orders: OrderPhotoService,
    config: ConfigService,
  ) {
    this.ownerChatId = config.get<string>('TELEGRAM_OWNER_CHAT_ID') ?? '';
    this.trusted = new Set(
      `${this.ownerChatId},${config.get<string>('TELEGRAM_LEAD_WATCHER_IDS') ?? ''}`
        .split(/[,\s]+/)
        .filter(Boolean),
    );
  }

  onModuleInit(): void {
    this.updates.register((update) => this.handle(update));
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private inTurn<T>(job: () => Promise<T>): Promise<T> {
    const run = this.tail.then(job, job);
    this.tail = run.catch(() => undefined);
    return run;
  }

  // ── карточка заказа ────────────────────────────────────────────────

  /** Подключённые беседы — для выбора «куда отправить». */
  async chats(): Promise<{ mode: 'LIVE' | 'TEST'; title: string }[]> {
    const rows = await this.prisma.contractorChat.findMany({
      where: { mode: { in: ['LIVE', 'TEST'] } },
      orderBy: { mode: 'asc' },
    });
    return rows.map((r) => ({
      mode: r.mode as 'LIVE' | 'TEST',
      title: r.title,
    }));
  }

  async chatFor(mode: 'LIVE' | 'TEST'): Promise<ContractorChat> {
    const chat = await this.prisma.contractorChat.findFirst({
      where: { mode },
    });
    if (!chat) {
      throw new BadRequestException(
        'Беседа с подрядчиком не подключена: добавьте в неё бота и ответьте на его вопрос.',
      );
    }
    return chat;
  }

  /** Что отметил подрядчик и сколько ему платить. null — в беседу не слали. */
  async dealView(orderId: string) {
    const deal = await this.load(orderId);
    if (!deal) return null;
    const row = billRow(deal.order, deal, await this.deliveryPrice());
    const chat = await this.prisma.contractorChat.findUnique({
      where: { chatId: deal.chatId },
    });
    return {
      chatTitle: chat?.title ?? '',
      test: deal.test,
      readyAt: deal.readyAt,
      readyBy: deal.readyBy,
      deliveredAt: deal.deliveredAt,
      deliveredBy: deal.deliveredBy,
      paidTo: deal.paidTo as PaidTo | null,
      paidAmount: deal.paidAmount,
      paidAt: deal.paidAt,
      paidBy: deal.paidBy,
      due: dueFromClient(deal.order),
      handsOver: contractorHandsOver(deal.order),
      photoCount: deal.photoCount,
      photoUrl: deal.photoMessageId
        ? this.messageUrl(deal.chatId, deal.photoMessageId, chat?.topicPhotos)
        : null,
      messageUrl: this.messageUrl(
        deal.chatId,
        deal.messageId,
        chat?.topicOrders,
      ),
      bill: {
        ...row,
        deliveryOverride: deal.deliveryCost,
        paid: deal.billId !== null,
      },
    };
  }

  /** Правки владельца из карточки: сколько взять, доставка подрядчику. */
  async patchDeal(
    orderId: string,
    input: {
      collect?: number;
      paidInFull?: boolean;
      deliveryCost?: number | null;
    },
  ) {
    await this.inTurn(() => this.applyPatch(orderId, input));
    return this.dealView(orderId);
  }

  private async applyPatch(
    orderId: string,
    input: {
      collect?: number;
      paidInFull?: boolean;
      deliveryCost?: number | null;
    },
  ): Promise<void> {
    const deal = await this.load(orderId);
    if (!deal) throw new NotFoundException('Заказ в беседу не отправляли');
    if (input.deliveryCost !== undefined && deal.billId) {
      throw new BadRequestException('Этот заказ подрядчику уже оплачен.');
    }
    const collect = input.paidInFull ? 0 : input.collect;
    if (deal.test) {
      if (collect !== undefined) {
        await this.prisma.contractorDeal.update({
          where: { orderId },
          data: { testCollect: collect },
        });
      }
    } else if (input.paidInFull) {
      await this.prisma.orderPhoto.update({
        where: { id: orderId },
        data: { prepaidAmount: deal.order.totalOrder, contractorCollect: 0 },
      });
    } else if (input.collect !== undefined) {
      await this.prisma.orderPhoto.update({
        where: { id: orderId },
        data: { contractorCollect: input.collect },
      });
    }
    if (collect !== undefined)
      await this.log(orderId, 'collect', 'CRM', deal.test, collect);
    if (input.deliveryCost !== undefined) {
      await this.prisma.contractorDeal.update({
        where: { orderId },
        data: { deliveryCost: input.deliveryCost },
      });
    }
    // Холст уже у клиента, а деньги сошлись только сейчас — закрываем.
    if (input.paidInFull && deal.deliveredAt) await this.finish(orderId, false);
    await this.refresh(orderId);
    await this.refreshBill(deal.chatId);
  }

  // ── отправка заказа ────────────────────────────────────────────────

  /** Заказ в беседу. Не ушло — ошибка человеку, в заказе ничего не меняем. */
  send(
    orderId: string,
    taskText: string,
    chat: ContractorChat,
    testCollect: number | null = null,
  ): Promise<void> {
    return this.inTurn(() => this.post(orderId, taskText, chat, testCollect));
  }

  private async post(
    orderId: string,
    taskText: string,
    chat: ContractorChat,
    testCollect: number | null,
  ): Promise<void> {
    const found = await this.prisma.orderPhoto.findUnique({
      where: { id: orderId },
      select: ORDER_SELECT,
    });
    if (!found) throw new NotFoundException('Заказ не найден');
    const order =
      chat.mode === 'TEST'
        ? { ...found, contractorCollect: testCollect }
        : found;
    const previous = await this.prisma.contractorDeal.findUnique({
      where: { orderId },
    });
    const test = chat.mode === 'TEST';
    if (test && previous && !previous.test) {
      throw new BadRequestException(
        'Этот заказ уже в рабочей беседе с подрядчиком. Для проверки возьмите другой.',
      );
    }
    // Проба ничего не стоит — после неё начинаем с чистого листа. Настоящее
    // повторное задание: холст делают заново, а взятые деньги остаются.
    const keepMoney = previous && !previous.test && !test;
    const state = {
      test,
      text: withoutPaymentLine(taskText),
      readyAt: null,
      readyBy: null,
      deliveredAt: null,
      deliveredBy: null,
      paidTo: keepMoney ? previous.paidTo : null,
      paidAmount: keepMoney ? previous.paidAmount : null,
      paidAt: keepMoney ? previous.paidAt : null,
      paidBy: keepMoney ? previous.paidBy : null,
      photoCount: 0,
    };
    const text = dealText(order, state);
    const keyboard = dealKeyboard(order, state);
    const sent = await this.telegram.postMessage(chat.chatId, text, {
      replyMarkup: keyboard,
      threadId: chat.topicOrders,
    });
    if ('error' in sent) {
      throw new BadRequestException(
        `В беседу «${chat.title}» не ушло: ${sent.error}`,
      );
    }
    const data = {
      ...state,
      testCollect: test ? testCollect : null,
      chatId: chat.chatId,
      messageId: sent.messageId,
      active: true,
      shownHash: hashOf(text, keyboard),
      shownCollect: dueFromClient(order),
      shownCancelled: order.status === 'CANCELLED',
      askMessageId: null,
      photoHeaderId: null,
      photoMessageId: null,
      ...(keepMoney ? {} : { billId: null, billAmount: null }),
    };
    await this.prisma.contractorDeal.upsert({
      where: { orderId },
      create: { orderId, ...data },
      update: data,
    });
    await this.log(orderId, 'sent', 'CRM', test);
    if (previous) {
      // По старому сообщению больше ничего не нажать.
      await this.telegram.editMessageText(
        previous.chatId,
        previous.messageId,
        `${escapeHtml(previous.text)}\n\n⤵️ <i>Заказ отправлен заново — смотрите новое сообщение</i>`,
        { inline_keyboard: [] },
      );
    }
  }

  /** Макеты следом за заказом. Возвращает, что не ушло. */
  async sendFile(
    chat: ContractorChat,
    numberOrder: string,
    file: { name: string; body: Buffer },
  ): Promise<string | null> {
    const res = await this.telegram.sendDocument(
      chat.chatId,
      file.body,
      file.name,
      'application/octet-stream',
      `Макет к заказу ${escapeHtml(numberOrder)}`,
      chat.topicOrders ? String(chat.topicOrders) : undefined,
    );
    return 'error' in res ? res.error : null;
  }

  // ── сообщения Telegram ─────────────────────────────────────────────

  handle(update: TgUpdate): Promise<boolean> {
    return this.inTurn(() => this.process(update));
  }

  private async process(update: TgUpdate): Promise<boolean> {
    const cb = update.callback_query;
    const data = cb?.data ?? '';
    if (cb && [DEAL_CB, CHAT_CB, BILL_CB].some((p) => data.startsWith(p))) {
      let toast: string;
      try {
        toast = data.startsWith(DEAL_CB)
          ? await this.onDeal(cb, data)
          : data.startsWith(CHAT_CB)
            ? await this.onChatChoice(cb, data)
            : await this.onBill(cb, data);
      } catch (error) {
        this.logger.error(
          `Кнопка ${data}: ${(error as Error).message}`,
          (error as Error).stack,
        );
        toast = '❌ Не получилось, нажмите ещё раз';
      }
      await this.telegram.answerCallbackQuery(cb.id, toast);
      return true;
    }
    if (update.my_chat_member) {
      await this.onMembership(update.my_chat_member);
      return true;
    }
    if (update.message) return this.onMessage(update.message);
    return false;
  }

  /** Бота добавили в беседу — спрашиваем, зачем. Решает только Распечатка. */
  private async onMembership(event: TelegramMembership): Promise<void> {
    const chatId = String(event.chat.id);
    if (!['group', 'supergroup'].includes(event.chat.type)) return;
    const now = event.new_chat_member.status;
    const row = await this.prisma.contractorChat.findUnique({
      where: { chatId },
    });
    if (now === 'left' || now === 'kicked') {
      if (!row || row.mode === 'OFF') return;
      await this.prisma.contractorChat.update({
        where: { chatId },
        data: { mode: 'OFF' },
      });
      await this.telegram.sendToOwner(
        `⚠️ Бота убрали из беседы «${escapeHtml(row.title)}»: заказы по холстам туда больше не уходят.`,
      );
      return;
    }
    if (row && row.mode !== 'OFF') {
      // Дали права администратора — теперь можно завести темы.
      if (now === 'administrator') await this.ensureTopics(row, false);
      return;
    }
    const wasOut = ['left', 'kicked'].includes(event.old_chat_member.status);
    if (!wasOut || !this.trusted.has(String(event.from.id))) return;
    await this.telegram.postMessage(
      chatId,
      '👋 Я бот Распечатки. Отправлять сюда заказы по холстам?\n<i>Ответить может только Распечатка.</i>',
      {
        replyMarkup: {
          inline_keyboard: [
            [
              {
                text: '✅ Да, рабочая беседа с подрядчиком',
                callback_data: `${CHAT_CB}live`,
              },
            ],
            [{ text: '🧪 Да, для проверки', callback_data: `${CHAT_CB}test` }],
            [{ text: 'Нет', callback_data: `${CHAT_CB}off` }],
          ],
        },
      },
    );
  }

  private async onChatChoice(
    cb: TelegramCallback,
    data: string,
  ): Promise<string> {
    if (!this.trusted.has(String(cb.from?.id)))
      return 'Это решает только Распечатка';
    if (!cb.message) return '⚠️ Сообщение устарело';
    const chatId = String(cb.message.chat.id);
    const choice = data.slice(CHAT_CB.length);
    if (choice === 'topics') {
      const row = await this.prisma.contractorChat.findUnique({
        where: { chatId },
      });
      if (!row) return '⚠️ Беседа не подключена';
      return (await this.ensureTopics(row, true))
        ? '🗂 Темы готовы'
        : 'Пока не вышло';
    }
    const mode: ChatMode =
      choice === 'live' ? 'LIVE' : choice === 'test' ? 'TEST' : 'OFF';
    const title = cb.message.chat.title ?? 'Беседа';
    if (mode !== 'OFF') {
      // Рабочая беседа одна: иначе заказ ушёл бы неизвестно куда.
      await this.prisma.contractorChat.updateMany({
        where: { mode, chatId: { not: chatId } },
        data: { mode: 'OFF' },
      });
    }
    const row = await this.prisma.contractorChat.upsert({
      where: { chatId },
      create: { chatId, title, mode },
      update: { title, mode },
    });
    await this.telegram.editMessageText(
      chatId,
      cb.message.message_id,
      mode === 'OFF'
        ? 'Хорошо, заказы сюда не отправляю.'
        : mode === 'TEST'
          ? '🧪 Беседа для проверки подключена. Кнопки работают, статусы заказов в CRM не меняются.'
          : '✅ Беседа подключена. Сюда буду отправлять заказы по холстам.',
      { inline_keyboard: [] },
    );
    if (mode !== 'OFF') await this.ensureTopics(row, true);
    return mode === 'OFF' ? 'Не отправляю' : 'Подключено';
  }

  /** Создаёт недостающие темы. explain — сказать в беседе, если не вышло. */
  private async ensureTopics(
    row: ContractorChat,
    explain: boolean,
  ): Promise<boolean> {
    const missing = TOPICS.filter((t) => row[t.field] === null);
    if (missing.length === 0) return true;
    const info = await this.telegram.callApi('getChat', {
      chat_id: row.chatId,
    });
    const isForum =
      !('error' in info) &&
      Boolean((info.result as { is_forum?: boolean }).is_forum);
    let failed = !isForum;
    if (isForum) {
      for (const topic of missing) {
        const made = await this.telegram.callApi('createForumTopic', {
          chat_id: row.chatId,
          name: topic.name,
        });
        const id =
          'error' in made
            ? null
            : (made.result as { message_thread_id: number }).message_thread_id;
        if (!id) {
          failed = true;
          break;
        }
        await this.prisma.contractorChat.update({
          where: { chatId: row.chatId },
          data: { [topic.field]: id },
        });
        await this.telegram.postMessage(row.chatId, topic.intro, {
          threadId: id,
        });
      }
      if (!failed) {
        await this.telegram.callApi('editGeneralForumTopic', {
          chat_id: row.chatId,
          name: '💬 Общение',
        });
      }
    }
    if (failed && explain) {
      await this.telegram.postMessage(
        row.chatId,
        [
          '🗂 Чтобы я разложил всё по темам (заказы, готовые работы, доставка, расчёты):',
          '1. Настройки группы → «Темы» → включить.',
          '2. Сделайте меня администратором с правом «Управление темами».',
          'Потом нажмите кнопку. Без тем всё тоже работает, просто в одном потоке.',
        ].join('\n'),
        {
          replyMarkup: {
            inline_keyboard: [
              [{ text: '🗂 Создать темы', callback_data: `${CHAT_CB}topics` }],
            ],
          },
        },
      );
    }
    return !failed;
  }

  private async onDeal(cb: TelegramCallback, data: string): Promise<string> {
    const [orderId = '', action = ''] = data.slice(DEAL_CB.length).split(':');
    const deal = await this.load(orderId);
    if (!deal) return '⚠️ Заказ не найден';
    const { order } = deal;
    const who = nameOf(cb.from);

    if (action === 'close' || action === 'keep')
      return this.onOwnerAnswer(cb, deal, action, who);

    if (String(cb.message?.chat.id) !== deal.chatId)
      return '⚠️ Заказ теперь в другой беседе';
    if (action.startsWith('ph-')) {
      const first = Number(action.slice(3));
      const album = [...this.albums.values()].find((a) => a.first === first);
      if (album) album.orderId = orderId;
      await this.attachPhotos(orderId, first, album?.count ?? 1, who);
      if (cb.message) {
        await this.telegram.editMessageText(
          deal.chatId,
          cb.message.message_id,
          `📸 Фото к заказу <b>${shortNumber(order.numberOrder)}</b>`,
          { inline_keyboard: [] },
        );
      }
      return '📸 Записал';
    }
    if (cb.message?.message_id !== deal.messageId)
      return 'Заказ отправляли заново — нажмите в последнем сообщении по нему';
    if (order.status === 'CANCELLED') {
      await this.refresh(orderId);
      return '🚫 Заказ отменён';
    }

    let toast = '✅ Записал';
    if (action === 'ready') {
      await this.markReady(deal, who);
      toast = '✅ Готов. Пришлите, пожалуйста, фото';
    } else if (action === 'unready') {
      await this.prisma.contractorDeal.update({
        where: { orderId },
        data: { readyAt: null, readyBy: null },
      });
      await this.log(orderId, 'unready', who, deal.test);
      if (order.status === 'READY') await this.move(deal, EnumStatus.SENT);
      toast = '↩️ Вернул: ещё не готов';
    } else if (action === 'delivered') {
      if (!deal.deliveredAt) {
        await this.prisma.contractorDeal.update({
          where: { orderId },
          data: { deliveredAt: new Date(), deliveredBy: who },
        });
        await this.log(orderId, 'delivered', who, deal.test);
        await this.finish(orderId, true);
      }
      toast =
        !deal.paidTo && dueFromClient(order) > 0
          ? 'Кто получил деньги? Нажмите ниже'
          : '✅ Записал';
    } else if (action === 'undeliver') {
      if (!deal.test && isClosed(order.status))
        return 'Заказ уже закрыт — напишите в «Общение»';
      await this.prisma.contractorDeal.update({
        where: { orderId },
        data: { deliveredAt: null, deliveredBy: null, askMessageId: null },
      });
      await this.log(orderId, 'undelivered', who, deal.test);
      toast = '↩️ Вернул: ещё не доставлен';
    } else if (action === 'fix') {
      await this.telegram.editMessageReplyMarkup(
        deal.chatId,
        deal.messageId,
        payKeyboard(order, true),
      );
      return 'Выберите, как было на самом деле';
    } else if (action === 'back') {
      await this.telegram.editMessageReplyMarkup(
        deal.chatId,
        deal.messageId,
        dealKeyboard(order, deal),
      );
      return 'Без изменений';
    } else if (action === 'other') {
      return this.askAmount(deal, cb.from);
    } else if (action.startsWith('took-')) {
      const due = dueFromClient(order);
      if (Number(action.slice(5)) !== due) {
        await this.refresh(orderId, true);
        return `Сумма изменилась: теперь ${rub(due)}. Проверьте и нажмите ещё раз`;
      }
      await this.pay(deal, 'CONTRACTOR', due, who);
      toast = `💵 Записал: вы взяли ${rub(due)}`;
    } else if (action === 'owner') {
      await this.pay(deal, 'OWNER', dueFromClient(order), who);
      toast = '📲 Записал: деньги у Распечатки';
    } else if (action === 'none') {
      await this.pay(deal, 'NONE', 0, who);
      toast = '🚫 Записал: не оплатил';
    } else {
      return '⚠️ Неизвестная кнопка';
    }
    // Ответили кнопкой или отменили доставку — вопрос про сумму больше не нужен.
    if (/^(took-|owner$|none$|undeliver$)/.test(action))
      await this.dropQuestion(deal);
    await this.refresh(orderId);
    await this.refreshBill(deal.chatId);
    return toast;
  }

  /**
   * Вопрос с полем ответа: в беседе без прав администратора бот видит только
   * ответы себе. Такое сообщение Telegram править не даёт — переспрашиваем
   * новым.
   */
  private async askAmount(
    deal: DealWithOrder,
    from: TelegramUser | undefined,
    again?: { problem: string; replyTo: number },
  ): Promise<string> {
    const chat = await this.prisma.contractorChat.findUnique({
      where: { chatId: deal.chatId },
    });
    const mention = from
      ? `<a href="tg://user?id=${from.id}">${escapeHtml(nameOf(from))}</a>, `
      : '';
    const number = shortNumber(deal.order.numberOrder);
    const asked = await this.telegram.postMessage(
      deal.chatId,
      again
        ? `✏️ Заказ <b>${number}</b>. ${again.problem}`
        : `✏️ ${mention}сколько вы взяли с клиента по заказу <b>${number}</b>? Ответьте числом, например 1425`,
      {
        replyTo: again?.replyTo ?? deal.messageId,
        threadId: chat?.topicOrders,
        replyMarkup: {
          force_reply: true,
          selective: Boolean(from),
          input_field_placeholder: 'Сумма, ₽',
        },
      },
    );
    if ('error' in asked) return '❌ Не получилось спросить, нажмите ещё раз';
    await this.dropQuestion(deal);
    await this.prisma.contractorDeal.update({
      where: { orderId: deal.orderId },
      data: { askMessageId: asked.messageId },
    });
    return 'Напишите сумму ответом на сообщение бота';
  }

  /** Вопрос уже не нужен — убираем, чтобы на него не ответили ещё раз. */
  private async dropQuestion(deal: DealWithOrder): Promise<void> {
    if (!deal.askMessageId) return;
    await this.telegram.callApi('deleteMessage', {
      chat_id: deal.chatId,
      message_id: deal.askMessageId,
    });
  }

  private async onMessage(message: TelegramMessage): Promise<boolean> {
    const chatId = String(message.chat.id);
    if (message.migrate_to_chat_id) {
      await this.onMigrate(chatId, String(message.migrate_to_chat_id));
      return false;
    }
    try {
      if (await this.onAmount(chatId, message)) return true;
      return await this.onPhoto(chatId, message);
    } catch (error) {
      this.logger.error(
        `Сообщение в беседе ${chatId}: ${(error as Error).message}`,
        (error as Error).stack,
      );
      return true;
    }
  }

  private async onAmount(
    chatId: string,
    message: TelegramMessage,
  ): Promise<boolean> {
    if (!message.text) return false;
    const found = await this.askedDeal(chatId, message);
    const deal = found ? await this.load(found.orderId) : null;
    if (!deal) return false;
    const amount = parseAmount(message.text);
    const problem =
      amount === null
        ? 'Не понял сумму. Ответьте одним числом, например 1425'
        : amount > deal.order.totalOrder
          ? `${rub(amount)} — это больше, чем стоит весь заказ. Проверьте и напишите ещё раз`
          : null;
    if (problem || amount === null) {
      await this.askAmount(deal, message.from, {
        problem: problem ?? '',
        replyTo: message.message_id,
      });
      return true;
    }
    const who = nameOf(message.from);
    await this.pay(deal, amount > 0 ? 'CONTRACTOR' : 'NONE', amount, who);
    const chat = await this.prisma.contractorChat.findUnique({
      where: { chatId },
    });
    await this.telegram.postMessage(
      chatId,
      `✅ Заказ <b>${shortNumber(deal.order.numberOrder)}</b>: записал — ${amount > 0 ? `вы взяли с клиента ${rub(amount)}` : 'оплаты не было'}.`,
      { replyTo: message.message_id, threadId: chat?.topicOrders },
    );
    await this.dropQuestion(deal);
    await this.refresh(deal.orderId);
    await this.refreshBill(chatId);
    return true;
  }

  /**
   * На чей вопрос ответили. Одно число без «ответить» тоже годится, если бот
   * ждёт сумму ровно по одному заказу и написали там же, где он спросил.
   */
  private async askedDeal(
    chatId: string,
    message: TelegramMessage,
  ): Promise<{ orderId: string } | null> {
    const replied = message.reply_to_message?.message_id;
    if (replied) {
      const byReply = await this.prisma.contractorDeal.findFirst({
        where: { chatId, askMessageId: replied },
        select: { orderId: true },
      });
      if (byReply) return byReply;
    }
    if (!/^\s*\d[\d\s.]*(₽|р|руб)?\.?\s*$/i.test(message.text ?? ''))
      return null;
    const waiting = await this.prisma.contractorDeal.findMany({
      where: { chatId, askMessageId: { not: null } },
      select: { orderId: true },
      take: 2,
    });
    if (waiting.length !== 1) return null;
    const chat = await this.prisma.contractorChat.findUnique({
      where: { chatId },
    });
    return (message.message_thread_id ?? null) === (chat?.topicOrders ?? null)
      ? waiting[0]
      : null;
  }

  // ── фото готовых работ ─────────────────────────────────────────────

  private async onPhoto(
    chatId: string,
    message: TelegramMessage,
  ): Promise<boolean> {
    const isImage =
      Boolean(message.photo?.length) ||
      Boolean(message.document?.mime_type?.startsWith('image/'));
    if (!isImage) return false;
    const chat = await this.prisma.contractorChat.findUnique({
      where: { chatId },
    });
    if (!chat || chat.mode === 'OFF') return false;
    const who = nameOf(message.from);

    const album = message.media_group_id
      ? this.albums.get(message.media_group_id)
      : undefined;
    if (album) {
      album.count += 1;
      if (album.orderId)
        await this.attachPhotos(album.orderId, album.first, 1, who);
      return true;
    }

    const replied = message.reply_to_message?.message_id;
    const inPhotos =
      chat.topicPhotos !== null &&
      message.message_thread_id === chat.topicPhotos;
    const byReply = replied
      ? await this.prisma.contractorDeal.findFirst({
          where: {
            chatId,
            OR: [
              { photoHeaderId: replied },
              // Ответ на сам заказ — тоже его фото: так подрядчик и привык.
              { messageId: replied },
            ],
          },
          select: { orderId: true },
        })
      : null;
    // Без темы для фото снимок без ответа — это может быть что угодно.
    if (!byReply && !inPhotos) return false;

    const waiting = byReply
      ? []
      : await this.prisma.contractorDeal.findMany({
          where: {
            chatId,
            active: true,
            photoCount: 0,
            order: { status: { not: 'CANCELLED' } },
          },
          select: {
            orderId: true,
            readyAt: true,
            order: { select: ORDER_SELECT },
          },
          orderBy: [
            { readyAt: { sort: 'desc', nulls: 'last' } },
            { createdAt: 'asc' },
          ],
          take: 30,
        });
    const caption = message.caption ?? '';
    const byCaption = waiting.filter((d) => {
      const tail = d.order.numberOrder.split('-').pop() ?? '';
      return tail && new RegExp(`(^|\\D)${tail}(\\D|$)`).test(caption);
    });
    const ready = waiting.filter((d) => d.readyAt);
    const orderId =
      byReply?.orderId ??
      (byCaption.length === 1
        ? byCaption[0].orderId
        : ready.length === 1 && !caption
          ? ready[0].orderId
          : null);

    if (message.media_group_id) {
      if (this.albums.size > 200) this.albums.clear();
      this.albums.set(message.media_group_id, {
        first: message.message_id,
        count: 1,
        orderId,
      });
    }
    if (orderId) {
      await this.attachPhotos(orderId, message.message_id, 1, who);
      return true;
    }
    if (waiting.length === 0) return true;
    await this.telegram.postMessage(chatId, '📸 К какому заказу эти фото?', {
      replyTo: message.message_id,
      threadId: chat.topicPhotos,
      replyMarkup: {
        inline_keyboard: waiting.slice(0, 8).map((d) => [
          {
            text: `${shortNumber(d.order.numberOrder)} · ${d.order.canvasItems[0]?.formatCanvas ?? 'холст'}`,
            callback_data: `${DEAL_CB}${d.orderId}:ph-${message.message_id}`,
          },
        ]),
      },
    });
    return true;
  }

  /** Фото готового холста: раз прислали — значит, он готов. */
  private async attachPhotos(
    orderId: string,
    messageId: number,
    count: number,
    who: string,
  ): Promise<void> {
    const deal = await this.load(orderId);
    if (!deal) return;
    await this.prisma.contractorDeal.update({
      where: { orderId },
      data: {
        photoCount: { increment: count },
        ...(deal.photoMessageId ? {} : { photoMessageId: messageId }),
      },
    });
    if (deal.photoCount === 0) {
      await this.log(orderId, 'photo', who, deal.test);
      await this.telegram.callApi('setMessageReaction', {
        chat_id: deal.chatId,
        message_id: messageId,
        reaction: [{ type: 'emoji', emoji: '👍' }],
      });
      if (!deal.readyAt) await this.markReady(deal, who, false);
    }
    await this.refresh(orderId);
    await this.refreshBill(deal.chatId);
  }

  // ── что происходит с заказом ───────────────────────────────────────

  private async markReady(
    deal: DealWithOrder,
    who: string,
    askPhoto = true,
  ): Promise<void> {
    if (deal.readyAt) return;
    await this.prisma.contractorDeal.update({
      where: { orderId: deal.orderId },
      data: { readyAt: new Date(), readyBy: who },
    });
    await this.log(deal.orderId, 'ready', who, deal.test);
    if (canBecomeReady(deal.order.status))
      await this.move(deal, EnumStatus.READY);
    if (!askPhoto || deal.photoCount > 0 || deal.photoHeaderId) return;
    const chat = await this.prisma.contractorChat.findUnique({
      where: { chatId: deal.chatId },
    });
    const items = deal.order.canvasItems
      .map((i) => `• ${escapeHtml(i.formatCanvas)} — ${i.quantity} шт`)
      .join('\n');
    const header = await this.telegram.postMessage(
      deal.chatId,
      `📸 Заказ <b>${escapeHtml(deal.order.numberOrder)}</b> готов\n${items}\n\nПришлите фото ответом на это сообщение.`,
      chat?.topicPhotos
        ? { threadId: chat.topicPhotos }
        : { replyTo: deal.messageId },
    );
    if ('messageId' in header) {
      await this.prisma.contractorDeal.update({
        where: { orderId: deal.orderId },
        data: { photoHeaderId: header.messageId },
      });
    }
  }

  private async pay(
    deal: DealWithOrder,
    paidTo: PaidTo,
    amount: number,
    who: string,
  ): Promise<void> {
    await this.prisma.contractorDeal.update({
      where: { orderId: deal.orderId },
      data: {
        paidTo,
        paidAmount: amount,
        paidAt: new Date(),
        paidBy: who,
        askMessageId: null,
      },
    });
    await this.log(
      deal.orderId,
      `paid-${paidTo.toLowerCase()}`,
      who,
      deal.test,
      amount,
    );
    if (deal.billId) {
      await this.tellOwner(
        deal,
        `Подрядчик исправил оплату, а заказ уже был в оплаченном расчёте: было ${paidWords(deal.paidTo, deal.paidAmount)}, стало ${paidWords(paidTo, amount)}. Учтите разницу в следующем расчёте.`,
        false,
      );
    }
    await this.finish(deal.orderId, true);
  }

  /** Холст у клиента: закрываем заказ или зовём владельца проверить деньги. */
  private async finish(orderId: string, notify: boolean): Promise<void> {
    const deal = await this.load(orderId);
    if (!deal?.deliveredAt) return;
    if (canBecomeReady(deal.order.status))
      await this.move(deal, EnumStatus.READY);
    const { close, alert } = settle(deal.order, deal);
    const closed = isClosed(deal.order.status);
    let problem: string | null = null;
    if (close && !closed) problem = await this.move(deal, EnumStatus.PAID);
    if (!notify) return;
    const text = [alert, problem && `Закрыть заказ не вышло: ${problem}`]
      .filter(Boolean)
      .join('\n');
    if (text) await this.tellOwner(deal, text, !close && !closed);
  }

  private async tellOwner(
    deal: DealWithOrder,
    text: string,
    askClose: boolean,
  ): Promise<void> {
    if (!this.ownerChatId) return;
    await this.telegram.postMessage(
      this.ownerChatId,
      `${deal.test ? '🧪 Проверка. ' : ''}🖼 Холст <code>${deal.order.numberOrder}</code>${deal.deliveredAt ? ' у клиента' : ''}.\n${escapeHtml(text)}`,
      askClose
        ? {
            replyMarkup: {
              inline_keyboard: [
                [
                  {
                    text: '✅ Деньги получены, закрыть заказ',
                    callback_data: `${DEAL_CB}${deal.orderId}:close`,
                  },
                ],
                [
                  {
                    text: 'Пока не закрывать',
                    callback_data: `${DEAL_CB}${deal.orderId}:keep`,
                  },
                ],
              ],
            },
          }
        : {},
    );
  }

  private async onOwnerAnswer(
    cb: TelegramCallback,
    deal: DealWithOrder,
    action: 'close' | 'keep',
    who: string,
  ): Promise<string> {
    if (!this.trusted.has(String(cb.from?.id)))
      return 'Это решает только Распечатка';
    let note = 'Заказ оставил открытым.';
    if (action === 'close') {
      const problem = isClosed(deal.order.status)
        ? null
        : await this.move(deal, EnumStatus.PAID);
      if (problem) return `Не закрылся: ${problem}`.slice(0, 190);
      await this.log(deal.orderId, 'owner-close', who, deal.test);
      note = deal.test
        ? '✅ Проверка: по настоящему заказу здесь был бы «Оплачен».'
        : '✅ Деньги получены, заказ закрыт — «Оплачен».';
      await this.refresh(deal.orderId);
    }
    if (cb.message) {
      await this.telegram.editMessageText(
        String(cb.message.chat.id),
        cb.message.message_id,
        `🖼 Холст <code>${deal.order.numberOrder}</code>\n${note}`,
        { inline_keyboard: [] },
      );
    }
    return action === 'close' ? '✅ Закрыт' : 'Хорошо';
  }

  /** Меняет статус заказа. Проверка статусы не трогает. Ответ — причина отказа. */
  private async move(
    deal: DealWithOrder,
    status: EnumStatus,
  ): Promise<string | null> {
    if (deal.test) return null;
    try {
      // Автор — администратор: на него же записывается расход подрядчику.
      const admin = await this.prisma.user.findFirst({
        where: { role: EnumRole.ADMIN },
        select: { id: true },
        orderBy: { createdAt: 'asc' },
      });
      if (!admin) return 'в CRM нет администратора';
      await this.orders.updateStatusOrder(
        deal.orderId,
        { status },
        admin.id,
        EnumRole.ADMIN,
        { automatic: true },
      );
      return null;
    } catch (error) {
      const reason = (error as Error).message;
      this.logger.warn(
        `Заказ ${deal.order.numberOrder}: статус ${status} не встал — ${reason}`,
      );
      return reason;
    }
  }

  // ── сообщение в согласии с заказом ─────────────────────────────────

  private async load(orderId: string): Promise<DealWithOrder | null> {
    const deal = await this.prisma.contractorDeal.findUnique({
      where: { orderId },
      include: { order: { select: ORDER_SELECT } },
    });
    return deal && forReading(deal);
  }

  /** Правит сообщение, если в заказе что-то поменялось. */
  async refresh(orderId: string, force = false): Promise<void> {
    const deal = await this.load(orderId);
    if (!deal) return;
    const { order } = deal;
    const text = dealText(order, deal);
    const keyboard = dealKeyboard(order, deal);
    const hash = hashOf(text, keyboard);
    const due = dueFromClient(order);
    const cancelled = order.status === 'CANCELLED';

    if (force || hash !== deal.shownHash) {
      const error = await this.telegram.editMessageText(
        deal.chatId,
        deal.messageId,
        text,
        keyboard,
      );
      if (error) {
        // Сообщение удалили — править больше нечего. Остальное (сеть
        // моргнула) попробуем на следующем круге: отпечаток не меняем.
        if (/message to edit not found|MESSAGE_ID_INVALID/i.test(error)) {
          await this.prisma.contractorDeal.update({
            where: { orderId },
            data: { active: false },
          });
        }
        return;
      }
    }
    // Правка молчаливая: о деньгах и отмене говорим отдельным сообщением.
    const waits = !deal.deliveredAt && !deal.paidTo;
    const notice =
      cancelled && !deal.shownCancelled
        ? `🚫 Заказ <b>${shortNumber(order.numberOrder)}</b> отменён. Делать и везти его не нужно.`
        : !cancelled &&
            waits &&
            deal.shownCollect !== null &&
            due !== deal.shownCollect
          ? due > 0
            ? `❗️ Заказ <b>${shortNumber(order.numberOrder)}</b>: взять с клиента нужно ${rub(due)}, а не ${rub(deal.shownCollect)}.`
            : `❗️ Заказ <b>${shortNumber(order.numberOrder)}</b>: с клиента ничего не берите — он уже оплатил Распечатке.`
          : null;
    if (notice) {
      const chat = await this.prisma.contractorChat.findUnique({
        where: { chatId: deal.chatId },
      });
      await this.telegram.postMessage(deal.chatId, notice, {
        replyTo: deal.messageId,
        threadId: chat?.topicOrders,
      });
    }
    const finished =
      cancelled ||
      (isClosed(order.status) &&
        (Boolean(deal.deliveredAt) || !contractorHandsOver(order)));
    await this.prisma.contractorDeal.update({
      where: { orderId },
      data: {
        shownHash: hash,
        shownCollect: due,
        shownCancelled: cancelled,
        active: !finished,
      },
    });
  }

  /** Раз в полминуты: заказ поменяли в CRM — беседа узнаёт сама. */
  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const chats = await this.prisma.contractorChat.findMany({
        where: { mode: { not: 'OFF' } },
        select: { chatId: true },
      });
      if (chats.length === 0) return;
      const deals = await this.prisma.contractorDeal.findMany({
        where: {
          active: true,
          chatId: { in: chats.map((c) => c.chatId) },
          createdAt: { gt: new Date(Date.now() - ACTIVE_DAYS * DAY_MS) },
        },
        select: { orderId: true },
      });
      // По одному в очередь: нажатие кнопки не ждёт конца всей сверки.
      for (const { orderId } of deals)
        await this.inTurn(() => this.refresh(orderId));
      for (const { chatId } of chats)
        await this.inTurn(() => this.refreshBill(chatId));
    } catch (error) {
      this.logger.warn(
        `Беседа с подрядчиком: сверка не удалась — ${(error as Error).message}`,
      );
    } finally {
      this.ticking = false;
    }
  }

  // ── расчёты ────────────────────────────────────────────────────────

  private async deliveryPrice(): Promise<number> {
    const settings = await this.prisma.partnerSettings.findUnique({
      where: { id: 'default' },
      select: { canvasDeliveryCost: true },
    });
    return settings?.canvasDeliveryCost ?? 700;
  }

  /** Сданные и ещё не оплаченные подрядчику заказы. */
  private async unpaid(chatId: string) {
    const base = await this.deliveryPrice();
    const deals = await this.prisma.contractorDeal.findMany({
      where: { chatId, billId: null },
      include: { order: { select: ORDER_SELECT } },
      orderBy: [{ deliveredAt: 'asc' }, { readyAt: 'asc' }],
    });
    const rows: (BillRow & { dealId: string })[] = [];
    const waiting: string[] = [];
    for (const deal of deals.map(forReading)) {
      const ready = readyForBill(deal.order, deal);
      if (ready === null) waiting.push(deal.order.numberOrder);
      if (ready)
        rows.push({ ...billRow(deal.order, deal, base), dealId: deal.id });
    }
    return { rows, waiting };
  }

  async refreshBill(chatId: string): Promise<void> {
    const chat = await this.prisma.contractorChat.findUnique({
      where: { chatId },
    });
    if (!chat || chat.mode === 'OFF') return;
    const { rows, waiting } = await this.unpaid(chatId);
    const open = await this.prisma.contractorBill.findFirst({
      where: { chatId, status: 'OPEN' },
    });
    if (!open && rows.length === 0 && waiting.length === 0) return;
    const text = billText(rows, waiting, chat.mode === 'TEST');
    const total = billTotal(rows);
    if (!open) {
      const sent = await this.telegram.postMessage(chatId, text, {
        threadId: chat.topicMoney,
      });
      if ('error' in sent) return;
      const bill = await this.prisma.contractorBill.create({
        data: { chatId, messageId: sent.messageId },
      });
      await this.telegram.callApi('pinChatMessage', {
        chat_id: chatId,
        message_id: sent.messageId,
        disable_notification: true,
      });
      await this.showBill(bill, text, billKeyboard(bill.id, rows, total));
      return;
    }
    await this.showBill(open, text, billKeyboard(open.id, rows, total));
  }

  private async showBill(
    bill: { id: string; chatId: string; messageId: number; shownHash: string },
    text: string,
    keyboard: Keyboard,
  ): Promise<void> {
    const hash = hashOf(text, keyboard);
    if (hash === bill.shownHash) return;
    const error = await this.telegram.editMessageText(
      bill.chatId,
      bill.messageId,
      text,
      keyboard,
    );
    if (error) return;
    await this.prisma.contractorBill.update({
      where: { id: bill.id },
      data: { shownHash: hash },
    });
  }

  private async onBill(cb: TelegramCallback, data: string): Promise<string> {
    if (!this.trusted.has(String(cb.from?.id)))
      return 'Оплату отмечает только Распечатка';
    const [billId = '', action = ''] = data.slice(BILL_CB.length).split(':');
    const bill = await this.prisma.contractorBill.findUnique({
      where: { id: billId },
    });
    if (!bill || bill.status !== 'OPEN') return 'Этот расчёт уже закрыт';
    const chat = await this.prisma.contractorChat.findUnique({
      where: { chatId: bill.chatId },
    });
    const { rows, waiting } = await this.unpaid(bill.chatId);
    const total = billTotal(rows);
    const test = chat?.mode === 'TEST';
    const redraw = () =>
      this.showBill(
        { ...bill, shownHash: '' },
        billText(rows, waiting, test),
        billKeyboard(bill.id, rows, total),
      );
    if (action === 'no') {
      await redraw();
      return 'Не отмечаю';
    }
    const [step, sum] = action.split('_');
    if (Number(sum) !== total || rows.length === 0) {
      await redraw();
      return 'Сумма изменилась, проверьте и нажмите ещё раз';
    }
    if (step === 'pay') {
      await this.telegram.editMessageReplyMarkup(bill.chatId, bill.messageId, {
        inline_keyboard: [
          [
            {
              text: `Да, рассчитались: ${rub(total)}`,
              callback_data: `${BILL_CB}${bill.id}:yes_${total}`,
            },
          ],
          [{ text: '« Назад', callback_data: `${BILL_CB}${bill.id}:no` }],
        ],
      });
      return 'Точно оплатили?';
    }
    if (step !== 'yes') return '⚠️ Неизвестная кнопка';
    const paid = { at: new Date(), by: nameOf(cb.from) };
    await this.prisma.$transaction([
      ...rows.map((row) =>
        this.prisma.contractorDeal.update({
          where: { id: row.dealId },
          data: { billId: bill.id, billAmount: row.owed },
        }),
      ),
      this.prisma.contractorBill.update({
        where: { id: bill.id },
        data: { status: 'PAID', total, paidAt: paid.at, paidBy: paid.by },
      }),
    ]);
    await this.telegram.editMessageText(
      bill.chatId,
      bill.messageId,
      billText(rows, [], test, paid),
      { inline_keyboard: [] },
    );
    await this.telegram.callApi('unpinChatMessage', {
      chat_id: bill.chatId,
      message_id: bill.messageId,
    });
    // Кто-то ещё ждёт ответа про деньги — новый расчёт начинаем сразу.
    await this.refreshBill(bill.chatId);
    return '✅ Расчёт закрыт';
  }

  // ── служебное ──────────────────────────────────────────────────────

  /**
   * Беседа стала супергруппой (включили темы) — у неё новый номер, а старые
   * сообщения боту недоступны. Открытые заказы отправляем заново.
   */
  private async onMigrate(from: string, to: string): Promise<void> {
    const row = await this.prisma.contractorChat.findUnique({
      where: { chatId: from },
    });
    if (!row) return;
    const chat = await this.prisma.contractorChat.update({
      where: { chatId: from },
      data: { chatId: to },
    });
    await this.prisma.contractorDeal.updateMany({
      where: { chatId: from },
      data: { chatId: to },
    });
    await this.prisma.contractorBill.updateMany({
      where: { chatId: from, status: 'PAID' },
      data: { chatId: to },
    });
    // Открытый расчёт бот выложит заново.
    await this.prisma.contractorBill.deleteMany({
      where: { chatId: from, status: 'OPEN' },
    });
    const open = await this.prisma.contractorDeal.findMany({
      where: { chatId: to, active: true },
      include: { order: { select: ORDER_SELECT } },
      orderBy: { createdAt: 'asc' },
    });
    for (const deal of open) await this.repost(forReading(deal), chat);
    await this.refreshBill(to);
  }

  private async repost(
    deal: DealWithOrder,
    chat: ContractorChat,
  ): Promise<void> {
    const text = dealText(deal.order, deal);
    const keyboard = dealKeyboard(deal.order, deal);
    const sent = await this.telegram.postMessage(chat.chatId, text, {
      replyMarkup: keyboard,
      threadId: chat.topicOrders,
    });
    if ('error' in sent) return;
    await this.prisma.contractorDeal.update({
      where: { orderId: deal.orderId },
      data: {
        messageId: sent.messageId,
        shownHash: hashOf(text, keyboard),
        askMessageId: null,
        photoHeaderId: null,
      },
    });
  }

  private async log(
    orderId: string,
    action: string,
    by: string,
    test: boolean,
    amount?: number,
  ): Promise<void> {
    await this.prisma.contractorDealEvent.create({
      data: { orderId, action, by, test, amount: amount ?? null },
    });
  }

  /** Ссылка на сообщение. У обычной группы таких ссылок нет. */
  private messageUrl(
    chatId: string,
    messageId: number,
    topic?: number | null,
  ): string | null {
    if (!chatId.startsWith('-100')) return null;
    const path = topic ? `${topic}/${messageId}` : String(messageId);
    return `https://t.me/c/${chatId.slice(4)}/${path}`;
  }
}

function canBecomeReady(status: string): boolean {
  return (
    beforeContractor(status) || status === 'SENT' || status === 'IN_PROGRESS'
  );
}

function paidWords(paidTo: string | null, amount: number | null): string {
  if (paidTo === 'CONTRACTOR') return `подрядчик взял ${rub(amount ?? 0)}`;
  if (paidTo === 'OWNER') return `клиент перевёл вам ${rub(amount ?? 0)}`;
  return 'оплаты не было';
}

function nameOf(user: TelegramUser | undefined): string {
  return user?.first_name?.trim() || user?.username || 'подрядчик';
}

function hashOf(text: string, keyboard: Keyboard): string {
  return createHash('sha1')
    .update(text)
    .update(JSON.stringify(keyboard))
    .digest('hex');
}

function billKeyboard(
  billId: string,
  rows: BillRow[],
  total: number,
): Keyboard {
  if (rows.length === 0) return { inline_keyboard: [] };
  return {
    inline_keyboard: [
      [
        {
          text: total > 0 ? `✅ Оплатили ${rub(total)}` : '✅ Рассчитались',
          callback_data: `${BILL_CB}${billId}:pay_${total}`,
        },
      ],
    ],
  };
}
