import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TelegramUpdateService, TgUpdate } from './telegram-update.service';
import { telegramFetch } from './telegram-fetch';

/**
 * Сколько Telegram держит соединение, если обновлений нет. Намеренно коротко:
 * долгие соединения к api.telegram.org с этого сервера регулярно рвутся
 * фильтрацией («fetch failed»), а короткие проходят стабильно.
 */
const LONG_POLL_SECONDS = 10;
/** Свой таймаут — заметно больше серверного, чтобы не рвать нормальный ответ. */
const REQUEST_TIMEOUT_MS = (LONG_POLL_SECONDS + 10) * 1000;

/**
 * Получение нажатий на кнопки через long polling (getUpdates).
 *
 * Зачем не вебхук: Telegram не может достучаться до боевого сервера —
 * getWebhookInfo стабильно отдаёт «Connection timed out», а в логах nginx нет
 * ни одного его запроса. Исходящие соединения при этом работают (бот шлёт
 * сообщения), поэтому забираем обновления сами.
 *
 * Вебхук и getUpdates взаимоисключающи, поэтому при старте вебхук снимаем.
 */
@Injectable()
export class TelegramPollingService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TelegramPollingService.name);
  private readonly token: string;
  private readonly enabled: boolean;
  private offset = 0;
  private stopped = false;

  constructor(
    config: ConfigService,
    private readonly updates: TelegramUpdateService,
  ) {
    this.token = config.get<string>('TELEGRAM_BOT_TOKEN') ?? '';
    // Выключатель на случай, если вебхук once again заработает или нужно
    // погасить поллинг, не выкатывая код.
    this.enabled = config.get<string>('TELEGRAM_POLLING_ENABLED') !== 'false';
  }

  onModuleInit() {
    if (!this.enabled) {
      this.logger.log('Telegram polling выключен (TELEGRAM_POLLING_ENABLED=false)');
      return;
    }
    if (!this.token) {
      this.logger.warn('TELEGRAM_BOT_TOKEN не задан — поллинг не запускается');
      return;
    }
    /*
     * Не блокируем старт приложения: цикл живёт своей жизнью.
     *
     * `catch` здесь — последний рубеж, и он не формальность. 14.11.2026
     * бэкенд ушёл в бесконечный рестарт: `start()` падал на первом же
     * запросе к Telegram (умер прокси), обещание никто не ловил, и Node
     * убивал процесс целиком. Вся CRM оказалась недоступна из-за молчания
     * мессенджера — притом что заказы, деньги и отчёты от него не зависят.
     */
    void this.start().catch((err) =>
      this.logger.error(
        `Telegram polling остановлен: ${err instanceof Error ? err.message : String(err)}`,
      ),
    );
  }

  onModuleDestroy() {
    this.stopped = true;
  }

  /**
   * Цикл опроса. Публичный ради тестов: именно его падение на первом запросе
   * уронило CRM 14.11.2026, и проверять это нужно без обхода приватности.
   */
  async start(): Promise<void> {
    this.logger.log('Telegram polling запущен');

    let failuresInARow = 0;
    /*
     * Вебхук снимаем внутри цикла, а не до него.
     *
     * getUpdates не работает, пока установлен вебхук, поэтому снять его
     * нужно — но раньше этот запрос стоял до цикла и без защиты: если
     * Telegram в момент старта недоступен (а он недоступен каждый раз,
     * когда падает посредник), падал весь процесс. Теперь попытка
     * повторяется вместе с опросом и прекращается, как только удалась.
     */
    let webhookCleared = false;

    while (!this.stopped) {
      try {
        if (!webhookCleared) {
          // Накопленные апдейты не сбрасываем — нажатия, сделанные до
          // старта, тоже обработаем.
          await this.call('deleteWebhook', { drop_pending_updates: false });
          webhookCleared = true;
        }
        const res = await this.call<TgUpdateWithId[]>('getUpdates', {
          offset: this.offset || undefined,
          timeout: LONG_POLL_SECONDS,
          // Сообщения нужны одной команде — /id: по ней бот отвечает,
          // в какой чат и тему он пишет. Без неё настроить личку владельца
          // или тему исполнителя можно только угадыванием.
          // my_chat_member — бота добавили в беседу с подрядчиком: там он
          // спрашивает владельца, слать ли туда заказы.
          allowed_updates: ['callback_query', 'message', 'my_chat_member'],
        });
        failuresInARow = 0;

        for (const update of res ?? []) {
          this.offset = update.update_id + 1;
          // Логируем каждое нажатие: иначе «кнопка не сработала» невозможно
          // отличить от «нажатие не дошло».
          const data = update.callback_query?.data ?? '(без данных)';
          const who =
            update.callback_query?.from?.username ??
            update.callback_query?.from?.first_name ??
            'неизвестно';
          if (update.callback_query) {
            this.logger.log(`Нажатие кнопки: ${data} от ${who}`);
          }
          try {
            await this.updates.handleUpdate(update);
          } catch (err) {
            this.logger.error('Ошибка обработки апдейта Telegram', err);
          }
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        failuresInARow += 1;
        // Обрывы long-poll здесь — норма (соединение режет фильтрация), поэтому
        // одиночные пишем как warn. Только серия подряд — уже настоящая авария.
        if (failuresInARow >= 5) {
          this.logger.error(
            `Telegram getUpdates падает ${failuresInARow} раз подряд: ${message}`,
          );
        } else {
          this.logger.warn(`Telegram getUpdates: ${message} — повтор`);
        }
        // Растущая пауза, но не длиннее 30 с — иначе нажатия ждут слишком долго.
        const backoff = Math.min(1000 * 2 ** (failuresInARow - 1), 30_000);
        await new Promise((r) => setTimeout(r, backoff));
      }
    }
  }

  private async call<T>(
    method: string,
    body: Record<string, unknown>,
  ): Promise<T | null> {
    const res = await telegramFetch(
      `https://api.telegram.org/bot${this.token}/${method}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
    );
    const json = (await res.json()) as { ok: boolean; result?: T; description?: string };
    if (!json.ok) {
      throw new Error(json.description ?? `${method} вернул ok=false`);
    }
    return json.result ?? null;
  }
}

type TgUpdateWithId = TgUpdate & { update_id: number };
