import { Injectable, Logger } from '@nestjs/common';

/**
 * Внутренняя шина событий заказа.
 *
 * Нужна из-за направления зависимостей: `MarketplaceModule` импортирует
 * `OrderPhotoModule` (кабинет заводит заказы), поэтому обратно — от смены
 * статуса к площадке — импорта быть не может. Раньше это решалось опросом:
 * каждые 15 минут сверка замечала, что заказ уже в производстве, и только
 * тогда отправляла посылку на сборку. Владелец видел это как «не сработало»:
 * он нажимал «Передан в производство» и шёл в кабинет, где отправление
 * ещё ждало отгрузки.
 *
 * Шина — не очередь: события живут в памяти процесса и теряются при
 * перезапуске. Это допустимо ровно потому, что у каждого подписчика есть
 * свой опрос, который доделает пропущенное. Событие ускоряет, а не
 * гарантирует: ничего, что нельзя потерять, через него идти не должно.
 */

/** Заказ переведён в «Передан в производство». */
export interface SentToProductionEvent {
  orderId: string;
  numberOrder: string;
  /** Заказ заведён из кабинета площадки — только такие интересны площадке. */
  isMarketplacePrint: boolean;
}

type Handler = (event: SentToProductionEvent) => void | Promise<void>;

/** Дольше ждать Ozon кнопка не должна: остальное доделает сверка. */
const WAIT_LIMIT_MS = 15_000;

@Injectable()
export class OrderEventsService {
  private readonly logger = new Logger(OrderEventsService.name);
  private readonly sentToProduction: Handler[] = [];

  onSentToProduction(handler: Handler): void {
    this.sentToProduction.push(handler);
  }

  emitSentToProduction(event: SentToProductionEvent): void {
    void this.runSentToProduction(event);
  }

  /**
   * То же событие, но с ожиданием подписчиков.
   *
   * Для кнопки «Отправить исполнителю»: человек должен сразу увидеть, что
   * отправление перешло в «Ожидает отгрузки», а не гадать до следующего
   * обновления. Ошибок наружу не бросает и ждёт не дольше предела: задание
   * исполнителю уже ушло, и сбой площадки его не отменяет.
   */
  async waitSentToProduction(event: SentToProductionEvent): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const limit = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, WAIT_LIMIT_MS);
    });
    await Promise.race([this.runSentToProduction(event), limit]);
    clearTimeout(timer);
  }

  /**
   * Обработчик не должен ронять ни смену статуса, ни процесс: статус уже
   * записан, а всё, что делает подписчик, — ускорение фоновой работы.
   */
  private async runSentToProduction(
    event: SentToProductionEvent,
  ): Promise<void> {
    await Promise.all(
      this.sentToProduction.map(async (handler) => {
        try {
          await handler(event);
        } catch (error) {
          this.logger.error(
            `Обработчик «передан в производство» упал на заказе ${event.numberOrder}`,
            error,
          );
        }
      }),
    );
  }
}
