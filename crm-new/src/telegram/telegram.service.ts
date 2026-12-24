import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { telegramFetch, telegramFormData } from './telegram-fetch';

/**
 * Итог отправки файла: номер сообщения или причина отказа.
 *
 * Раньше здесь было голое `false`, и настоящий ответ площадки оставался
 * только в логе сервера. На экране висело «Telegram не принял ТЗ-файл» —
 * фраза, по которой нельзя отличить «файл не доехал» от «бота выгнали из
 * чата». Разбор одного такого случая занял поход в логи вместо взгляда на
 * карточку заказа.
 */
export type TelegramSendResult = { messageId: number } | { error: string };

/** Ответ Telegram — человеку. Незнакомое отдаём как есть, а не прячем. */
export function describeTelegramError(status: number, body: string): string {
  const description = (() => {
    try {
      return (JSON.parse(body) as { description?: string }).description ?? body;
    } catch {
      return body;
    }
  })();

  const known: [RegExp, string][] = [
    [
      /there is no (document|photo) in the request/i,
      'файл не доехал до Telegram — тело запроса ушло пустым',
    ],
    [
      /file is too big|too large/i,
      'файл больше того, что принимает Telegram (50 МБ)',
    ],
    [
      /chat not found/i,
      'чат не найден: проверьте, что бот в нём есть (у футболок — TSHIRT_PARTNER_TELEGRAM_CHAT_ID)',
    ],
    [
      /bot was kicked|bot is not a member|not enough rights/i,
      'бота нет в чате или не хватает прав',
    ],
    [
      /message thread not found/i,
      'тема в чате не найдена: проверьте TSHIRT_PARTNER_TELEGRAM_THREAD_ID',
    ],
    [
      /caption is too long/i,
      'подпись длиннее 1024 символов — Telegram столько не принимает',
    ],
    [/can't parse entities/i, 'Telegram не разобрал разметку подписи'],
  ];
  for (const [pattern, explanation] of known) {
    if (pattern.test(description)) return explanation;
  }
  return `${description} (код ${status})`;
}

@Injectable()
export class TelegramService {
  private readonly logger = new Logger(TelegramService.name);
  private readonly token: string;
  private readonly groupChatId: string;
  /**
   * Писать ли в общую рабочую беседу.
   *
   * С 14.12.2026 по решению владельца бот в беседу не пишет ничего: ни план
   * дня, ни напоминания об отгрузках и отзывах, ни задачи. Назначение
   * заказа исполнителю приходит ему лично (User.telegramChatId) — это не
   * трогаем. Вернуть беседу — TELEGRAM_GROUP_ENABLED=true.
   */
  private readonly groupPostingEnabled: boolean;
  // Отдельный чат/тема для напоминаний об отзывах. Если не задан — падаем
  // обратно в общую рабочую группу (см. sendReviewReminder).
  private readonly reviewChatId: string;
  private readonly reviewThreadId: string;
  /**
   * Чат с задачами исполнителям. Пусто — общая рабочая группа.
   *
   * Отдельный чат, потому что у исполнителей свой: в нём по теме на каждого
   * («задачи Максима», «задачи Лёхи»), и задача приходит прямо туда, а не
   * тонет в общем потоке. Какая тема чья — хранится у самого сотрудника
   * (User.telegramTopicId), а не здесь: людей добавляют и меняют чаще, чем
   * перенастраивают чат.
   */
  private readonly executorChatId: string;
  /**
   * Личка владельца. Заявку с сайта он разбирает сам, и общая группа для
   * этого — лишние глаза и лишний шум: там работают исполнители.
   */
  private readonly ownerChatId: string;
  private readonly executorAlexeyThreadId: string;
  private readonly executorMaximThreadId: string;
  private readonly dailyPlanChatId: string;
  private readonly dailyPlanThreadId: string;
  /**
   * Кому ещё приходит заявка с сайта, кроме владельца.
   *
   * Заявку разбирает тот, кто первым её увидел, — а это не всегда один
   * человек: у рабочего аккаунта, где ведётся переписка с клиентом,
   * она должна лежать рядом с самой перепиской.
   */
  private readonly leadWatchers: string[];

  constructor(private config: ConfigService) {
    this.token = config.get<string>('TELEGRAM_BOT_TOKEN') ?? '';
    this.groupChatId = config.get<string>('TELEGRAM_GROUP_CHAT_ID') ?? '';
    this.groupPostingEnabled =
      (config.get<string>('TELEGRAM_GROUP_ENABLED') ?? '').trim() === 'true';
    this.reviewChatId = config.get<string>('TELEGRAM_REVIEW_CHAT_ID') ?? '';
    this.reviewThreadId = config.get<string>('TELEGRAM_REVIEW_THREAD_ID') ?? '';
    this.executorChatId = config.get<string>('TELEGRAM_EXECUTOR_CHAT_ID') ?? '';
    this.ownerChatId = config.get<string>('TELEGRAM_OWNER_CHAT_ID') ?? '';
    this.executorAlexeyThreadId =
      config.get<string>('TELEGRAM_EXECUTOR_ALEXEY_THREAD_ID') ?? '';
    this.executorMaximThreadId =
      config.get<string>('TELEGRAM_EXECUTOR_MAXIM_THREAD_ID') ?? '';
    this.dailyPlanChatId =
      config.get<string>('TELEGRAM_DAILY_PLAN_CHAT_ID') ?? '';
    this.dailyPlanThreadId =
      config.get<string>('TELEGRAM_DAILY_PLAN_THREAD_ID') ?? '';
    this.leadWatchers = parseChatIds(
      config.get<string>('TELEGRAM_LEAD_WATCHER_IDS') ?? '',
    );
  }

  /** Это общая беседа, а писать в неё владелец запретил. */
  private isMutedGroup(chatId: string): boolean {
    return (
      !this.groupPostingEnabled &&
      Boolean(this.groupChatId) &&
      String(chatId) === this.groupChatId
    );
  }

  /**
   * Отправляет сообщение в произвольный чат (parse_mode=HTML).
   * threadId — id темы форум-супергруппы (message_thread_id); если чат не форум,
   * не передавайте его.
   */
  async sendMessage(
    chatId: string,
    text: string,
    threadId?: string,
    replyMarkup?: unknown,
  ): Promise<boolean> {
    if (!this.token) {
      this.logger.warn('TELEGRAM_BOT_TOKEN not set — notification skipped');
      return false;
    }
    /*
      Беседа выключена — сообщение не уходит, но считается доставленным:
      иначе сторожа (напоминания, план дня) пытались бы отправить его
      снова на каждом проходе.
    */
    if (this.isMutedGroup(chatId)) {
      this.logger.log(`Беседа выключена (TELEGRAM_GROUP_ENABLED) — пропущено: ${text.slice(0, 60)}`);
      return true;
    }
    const url = `https://api.telegram.org/bot${this.token}/sendMessage`;
    try {
      const res = await telegramFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          ...(threadId ? { message_thread_id: Number(threadId) } : {}),
          text,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
        }),
      });
      if (!res.ok) {
        const body = await res.text();
        this.logger.error(
          `Telegram sendMessage failed [${res.status}]: ${body}`,
        );
        return false;
      }
      return true;
    } catch (err) {
      this.logger.error('Telegram sendMessage network error', err);
      return false;
    }
  }

  /**
   * Сообщение, номер которого нужен потом: править текст и кнопки, отвечать
   * на него. replyTo — ответом на это сообщение (удалили — уйдёт обычным).
   */
  async postMessage(
    chatId: string,
    text: string,
    options: {
      replyMarkup?: unknown;
      replyTo?: number;
      threadId?: number | null;
    } = {},
  ): Promise<TelegramSendResult> {
    const res = await this.callApi('sendMessage', {
      chat_id: chatId,
      ...(options.threadId ? { message_thread_id: options.threadId } : {}),
      text,
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      ...(options.replyMarkup ? { reply_markup: options.replyMarkup } : {}),
      ...(options.replyTo
        ? {
            reply_parameters: {
              message_id: options.replyTo,
              allow_sending_without_reply: true,
            },
          }
        : {}),
    });
    if ('error' in res) return res;
    const messageId = (res.result as { message_id?: number } | undefined)
      ?.message_id;
    return messageId
      ? { messageId }
      : { error: 'Telegram ответил без номера сообщения' };
  }

  /**
   * Новый текст и кнопки у сообщения бота. null — получилось, в том числе
   * когда менять было нечего; строка — почему нет.
   */
  async editMessageText(
    chatId: string,
    messageId: number,
    text: string,
    replyMarkup?: unknown,
  ): Promise<string | null> {
    const res = await this.callApi('editMessageText', {
      chat_id: chatId,
      message_id: messageId,
      text,
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
      ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
    });
    if (!('error' in res)) return null;
    return /message is not modified/i.test(res.error) ? null : res.error;
  }

  /** Любой метод Bot API: темы беседы, закрепление, реакции. */
  async callApi(
    method: string,
    body: Record<string, unknown>,
  ): Promise<{ result: unknown } | { error: string }> {
    if (!this.token) return { error: 'TELEGRAM_BOT_TOKEN не задан' };
    try {
      const res = await telegramFetch(
        `https://api.telegram.org/bot${this.token}/${method}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(20_000),
        },
      );
      if (!res.ok) {
        const raw = await res.text();
        if (!/message is not modified/i.test(raw)) {
          this.logger.warn(`Telegram ${method} [${res.status}]: ${raw}`);
        }
        return { error: describeTelegramError(res.status, raw) };
      }
      return { result: ((await res.json()) as { result?: unknown }).result };
    } catch (err) {
      this.logger.error(`Telegram ${method} network error`, err);
      return { error: err instanceof Error ? err.message : 'сеть недоступна' };
    }
  }

  async sendPhoto(
    chatId: string,
    photo: Buffer,
    filename: string,
    contentType: string,
    caption?: string,
    threadId?: string,
    replyMarkup?: unknown,
  ): Promise<TelegramSendResult> {
    return this.sendMultipart('sendPhoto', chatId, 'photo', photo, filename, {
      caption,
      contentType,
      threadId,
      replyMarkup,
    });
  }

  async sendDocument(
    chatId: string,
    document: Buffer,
    filename: string,
    contentType: string,
    caption?: string,
    threadId?: string,
    replyMarkup?: unknown,
  ): Promise<TelegramSendResult> {
    return this.sendMultipart(
      'sendDocument',
      chatId,
      'document',
      document,
      filename,
      { caption, contentType, threadId, replyMarkup },
    );
  }

  async answerCallbackQuery(
    callbackQueryId: string,
    text?: string,
  ): Promise<boolean> {
    if (!this.token) return false;
    try {
      const res = await telegramFetch(
        `https://api.telegram.org/bot${this.token}/answerCallbackQuery`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ callback_query_id: callbackQueryId, text }),
        },
      );
      return res.ok;
    } catch (err) {
      this.logger.error('Telegram answerCallbackQuery network error', err);
      return false;
    }
  }

  /**
   * Отправляет сообщение в общую рабочую группу (id из TELEGRAM_GROUP_CHAT_ID).
   * threadId — id темы (форум-топика) внутри этой группы: с ним сообщение
   * попадёт прямо в нужную тему (например, тему исполнителя).
   */
  async sendToGroup(text: string, threadId?: string): Promise<boolean> {
    if (!this.groupChatId) {
      this.logger.warn(
        'TELEGRAM_GROUP_CHAT_ID not set — group notification skipped',
      );
      return false;
    }
    return this.sendMessage(this.groupChatId, text, threadId);
  }

  /**
   * Сообщение лично владельцу (TELEGRAM_OWNER_CHAT_ID).
   *
   * Личку бот знает только по числовому идентификатору: по @нику Telegram
   * писать не умеет вовсе. Идентификатор узнаётся командой /id — бот
   * отвечает им в ответ на сообщение в личке.
   *
   * Не задан — уходит в общую группу, как раньше. Заявка дороже тишины:
   * отсутствие настройки не должно съедать уведомление о деньгах.
   */
  async sendToOwner(text: string): Promise<boolean> {
    if (this.ownerChatId) return this.sendMessage(this.ownerChatId, text);
    this.logger.warn(
      'TELEGRAM_OWNER_CHAT_ID не задан — уведомление ушло в общую группу',
    );
    return this.sendToGroup(text);
  }

  /**
   * Заявка с сайта — владельцу и всем, кто её разбирает.
   *
   * Отправляем каждому по отдельности, а не в общий чат: заявка — это
   * деньги, и она должна лежать там, где человек её точно увидит.
   * Дубликаты отсеиваем — один и тот же адрес в двух настройках не
   * должен превращаться в два одинаковых сообщения.
   *
   * Успехом считаем доставку хотя бы одному: молчание при одном
   * недоступном адресате было бы хуже лишней копии.
   */
  async sendLeadAlert(text: string): Promise<boolean> {
    const seen = new Set<string>();
    const results: boolean[] = [];

    if (this.ownerChatId) {
      seen.add(this.ownerChatId);
      results.push(await this.sendMessage(this.ownerChatId, text));
    }
    for (const chatId of this.leadWatchers) {
      if (seen.has(chatId)) continue;
      seen.add(chatId);
      results.push(await this.sendMessage(chatId, text));
    }

    if (results.length === 0) {
      // Ни одного личного адреса — заявка всё равно не должна пропасть.
      this.logger.warn(
        'Ни TELEGRAM_OWNER_CHAT_ID, ни TELEGRAM_LEAD_WATCHER_IDS не заданы — заявка ушла в общую группу',
      );
      return this.sendToGroup(text);
    }
    return results.some(Boolean);
  }

  /**
   * Сообщение исполнителю: задача, напоминание об отгрузке, срок.
   *
   * Адрес выбирается по убыванию личности:
   *   1. личка исполнителя (`directChatId`) — её видно сразу и искать
   *      ничего не нужно;
   *   2. его тема в чате исполнителей — туда же, но на виду у остальных;
   *   3. общая рабочая группа — последний рубеж, чтобы сообщение
   *      не пропало вовсе.
   *
   * Личка пустая у тех, кто не писал боту: Telegram не позволяет написать
   * человеку первым, пока он сам не начал переписку.
   */
  async sendToExecutor(
    text: string,
    threadId?: string,
    executorName?: string,
    telegramUsername?: string,
    directChatId?: string | null,
  ): Promise<boolean> {
    const direct = (directChatId ?? '').trim();
    if (direct) return this.sendMessage(direct, text);

    const chatId = this.executorChatId || this.groupChatId;
    if (!chatId) {
      this.logger.warn(
        'Ни TELEGRAM_EXECUTOR_CHAT_ID, ни TELEGRAM_GROUP_CHAT_ID не заданы — задача исполнителю не отправлена',
      );
      return false;
    }
    const knownExecutorThreadId = this.executorThreadIdFor(
      executorName,
      telegramUsername,
    );
    return this.sendMessage(chatId, text, knownExecutorThreadId || threadId);
  }

  private executorThreadIdFor(...names: (string | undefined)[]) {
    const parts = names
      .flatMap((value) =>
        (value ?? '')
          .replace(/^@/, '')
          .trim()
          .toLowerCase()
          .replace(/ё/g, 'е')
          .split(/[\s_.-]+/),
      )
      .filter(Boolean);

    if (
      parts.some(
        (part) =>
          /^(?:лех|леш|алекс)/.test(part) ||
          /^(?:leha|lekha|lyoha|lesha|lyosha|alex|alek|lex)/.test(part),
      )
    ) {
      return this.executorAlexeyThreadId || undefined;
    }
    if (
      parts.some(
        (part) =>
          /^(?:макс|самогов)/.test(part) ||
          /^(?:maxim|maksim|samogov)/.test(part),
      )
    ) {
      return this.executorMaximThreadId || undefined;
    }
    return undefined;
  }

  /** Ежедневный план отправляем в его тему, а без настройки — в общую группу. */
  async sendDailyPlan(text: string): Promise<boolean> {
    const chatId = this.dailyPlanChatId || this.groupChatId;
    if (!chatId) {
      this.logger.warn(
        'Ни TELEGRAM_DAILY_PLAN_CHAT_ID, ни TELEGRAM_GROUP_CHAT_ID не заданы — план дня не отправлен',
      );
      return false;
    }
    return this.sendMessage(
      chatId,
      text,
      this.dailyPlanChatId ? this.dailyPlanThreadId || undefined : undefined,
    );
  }

  /**
   * Напоминания об отзывах — в выделенный чат/тему (TELEGRAM_REVIEW_CHAT_ID
   * [+ TELEGRAM_REVIEW_THREAD_ID]). Если он не задан — в общую рабочую группу,
   * чтобы напоминания не пропали при отсутствии настройки.
   *
   * Беседа выключена — в личку владельцу. С 14 по 23.12.2026 они уходили
   * в никуда: беседа молчала, а заказ помечался «напомнили», и четырнадцать
   * просьб об отзыве потерялись.
   */
  async sendReviewReminder(
    text: string,
    replyMarkup?: unknown,
  ): Promise<boolean> {
    if (
      this.ownerChatId &&
      this.isMutedGroup(this.reviewChatId || this.groupChatId)
    ) {
      return this.sendMessage(this.ownerChatId, text, undefined, replyMarkup);
    }
    if (this.reviewChatId) {
      return this.sendMessage(
        this.reviewChatId,
        text,
        this.reviewThreadId || undefined,
        replyMarkup,
      );
    }
    return this.sendMessage(this.groupChatId, text, undefined, replyMarkup);
  }

  /**
   * Меняет только inline-клавиатуру у уже отправленного сообщения (например,
   * заменить кнопку на «✅ Отправлено»). chatId+messageId берём из callback_query.
   */
  async editMessageReplyMarkup(
    chatId: string | number,
    messageId: number,
    replyMarkup: unknown,
  ): Promise<boolean> {
    if (!this.token) return false;
    try {
      const res = await telegramFetch(
        `https://api.telegram.org/bot${this.token}/editMessageReplyMarkup`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: chatId,
            message_id: messageId,
            reply_markup: replyMarkup,
          }),
        },
      );
      return res.ok;
    } catch (err) {
      this.logger.error('Telegram editMessageReplyMarkup network error', err);
      return false;
    }
  }

  private async sendMultipart(
    method: 'sendPhoto' | 'sendDocument',
    chatId: string,
    fileField: 'photo' | 'document',
    file: Buffer,
    filename: string,
    options: {
      caption?: string;
      contentType: string;
      threadId?: string;
      replyMarkup?: unknown;
    },
  ): Promise<TelegramSendResult> {
    if (!this.token) {
      this.logger.warn('TELEGRAM_BOT_TOKEN not set — notification skipped');
      return { error: 'TELEGRAM_BOT_TOKEN не задан' };
    }

    const form = telegramFormData();
    form.set('chat_id', chatId);
    if (options.threadId) {
      form.set('message_thread_id', String(Number(options.threadId)));
    }
    if (options.caption) {
      form.set('caption', options.caption);
      form.set('parse_mode', 'HTML');
    }
    if (options.replyMarkup) {
      form.set('reply_markup', JSON.stringify(options.replyMarkup));
    }
    form.set(
      fileField,
      new Blob([file as unknown as BlobPart], { type: options.contentType }),
      filename,
    );

    try {
      const res = await telegramFetch(
        `https://api.telegram.org/bot${this.token}/${method}`,
        {
          method: 'POST',
          body: form,
        },
      );
      if (!res.ok) {
        const body = await res.text();
        this.logger.error(`Telegram ${method} failed [${res.status}]: ${body}`);
        return { error: describeTelegramError(res.status, body) };
      }
      const json = (await res
        .clone()
        .json()
        .catch(() => ({}))) as { result?: { message_id?: number } };
      const messageId = json.result?.message_id;
      return messageId
        ? { messageId }
        : { error: 'Telegram ответил без номера сообщения' };
    } catch (err) {
      this.logger.error(`Telegram ${method} network error`, err);
      return {
        error: err instanceof Error ? err.message : 'сеть недоступна',
      };
    }
  }
  async editMessageCaption(
    chatId: string,
    messageId: number,
    caption: string,
    replyMarkup?: unknown,
  ): Promise<boolean> {
    if (!this.token) return false;
    try {
      const res = await telegramFetch(
        `https://api.telegram.org/bot${this.token}/editMessageCaption`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: chatId,
            message_id: messageId,
            caption,
            parse_mode: 'HTML',
            ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
          }),
        },
      );
      if (!res.ok) {
        const body = await res.text();
        this.logger.warn(`editMessageCaption [${res.status}]: ${body}`);
      }
      return res.ok;
    } catch (err) {
      this.logger.error('editMessageCaption error', err);
      return false;
    }
  }
}

/**
 * Список чатов из переменной окружения: «123, 456».
 *
 * Пробелы и пустые куски отбрасываем, остальное оставляем как есть:
 * у групп идентификатор отрицательный, и «чистка нецифрового» сломала бы
 * ровно их.
 */
function parseChatIds(raw: string): string[] {
  return raw
    .split(/[,\s]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}
