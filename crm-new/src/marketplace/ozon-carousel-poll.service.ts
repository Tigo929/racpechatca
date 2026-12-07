import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { OzonCarouselService } from './ozon-carousel.service';

/**
 * Таймер «Карусели»: раз в полчаса проверяет, есть ли план на сегодня.
 *
 * С 07:00 по Москве: Ozon пересчитывает пороги бустинга ночью, и утренний
 * план опирается на свежие цифры. Сам план строится один раз в день —
 * повторные проходы видят его и ничего не делают.
 */
const POLL_INTERVAL_MS = 30 * 60 * 1000;
const START_HOUR_MSK = 7;

@Injectable()
export class OzonCarouselPollService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OzonCarouselPollService.name);
  private timer?: NodeJS.Timeout;
  private startupTimer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly carousel: OzonCarouselService) {}

  onModuleInit() {
    this.timer = setInterval(() => this.tick(), POLL_INTERVAL_MS);
    // После старта лимит Ozon сначала нужен экранам, а не фону.
    this.startupTimer = setTimeout(() => this.tick(), 10 * 60_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    if (this.startupTimer) clearTimeout(this.startupTimer);
  }

  private tick(): void {
    const hourMsk = (new Date().getUTCHours() + 3) % 24;
    if (hourMsk < START_HOUR_MSK || this.running) return;
    this.running = true;
    this.carousel
      .dailyTick()
      .catch((err: unknown) =>
        this.logger.error('Карусель Ozon: утренний план не собрался', err),
      )
      .finally(() => {
        this.running = false;
      });
  }
}
