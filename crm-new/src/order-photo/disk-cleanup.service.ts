import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import {
  isDiskConfigured,
  listDisk,
  trashOnDisk,
  type DiskItem,
} from 'src/yandex-disk/yandex-disk';
import { canCleanUp, cleanupRoots, orderNumberOfFolder } from './disk-cleanup';

/**
 * Убирает с Яндекс.Диска папки готовых заказов (правила —
 * в disk-cleanup.ts).
 *
 * Раз в 5 минут смотрит корневые папки из YANDEX_DISK_CLEANUP_FOLDERS
 * («1Входные фотки», «2Выходные фотки»), находит по имени папки заказ и,
 * если он готов, удаляет папку. Папку перепечатки, появившуюся после
 * «Готов», не трогает сутки.
 *
 * Удаление — в Корзину Диска, не насовсем: Диск хранит её там 30 дней,
 * папку можно вернуть. Синхронизация убирает её и с рабочего компьютера.
 *
 * Токен — тот же, которым сайт кладёт фото на Диск (YANDEX_DISK_TOKEN).
 * Нет токена или папок — уборка просто не включается.
 */

const STARTUP_DELAY_MS = 60_000;
const RUN_EVERY_MS = 5 * 60 * 1000;
/** Предохранитель: за проход не больше стольких папок. */
const MAX_PER_RUN = 100;

export interface DiskCleanupResult {
  deleted: string[];
  skipped: number;
}

@Injectable()
export class DiskCleanupService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DiskCleanupService.name);
  private timer?: NodeJS.Timeout;
  private startupTimer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly prisma: PrismaService) {}

  private roots(): string[] {
    return cleanupRoots(process.env.YANDEX_DISK_CLEANUP_FOLDERS);
  }

  isConfigured(): boolean {
    return isDiskConfigured() && this.roots().length > 0;
  }

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test') return;
    if (!this.isConfigured()) {
      this.logger.log(
        'Уборка Диска выключена: нет YANDEX_DISK_TOKEN или папок',
      );
      return;
    }
    const tick = () => void this.safeRun();
    this.startupTimer = setTimeout(tick, STARTUP_DELAY_MS);
    this.timer = setInterval(tick, RUN_EVERY_MS);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.startupTimer) clearTimeout(this.startupTimer);
  }

  private async safeRun(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.run();
    } catch (error) {
      // Не вышло — папки полежат до следующего прохода.
      this.logger.warn(`Уборка Диска не удалась: ${String(error)}`);
    } finally {
      this.running = false;
    }
  }

  async run(now = new Date()): Promise<DiskCleanupResult> {
    const result: DiskCleanupResult = { deleted: [], skipped: 0 };
    if (!this.isConfigured()) return result;

    for (const root of this.roots()) {
      const folders = (await listDisk(root)).filter((i) => i.type === 'dir');
      const byNumber = new Map<string, DiskItem[]>();
      for (const f of folders) {
        const number = orderNumberOfFolder(f.name);
        if (!number) continue;
        byNumber.set(number, [...(byNumber.get(number) ?? []), f]);
      }
      if (byNumber.size === 0) continue;

      const orders = await this.prisma.orderPhoto.findMany({
        where: { numberOrder: { in: [...byNumber.keys()] } },
        select: {
          id: true,
          numberOrder: true,
          productCategory: true,
          status: true,
          statusChangedAt: true,
          updatedAt: true,
        },
      });

      for (const order of orders) {
        for (const { name, created } of byNumber.get(order.numberOrder) ?? []) {
          if (!canCleanUp(order, created ? new Date(created) : null, now)) {
            result.skipped += 1;
            continue;
          }
          if (result.deleted.length >= MAX_PER_RUN) return result;
          const path = `${root}/${name}`;
          try {
            await trashOnDisk(path);
          } catch (error) {
            this.logger.warn(`Папку ${path} убрать не вышло: ${String(error)}`);
            continue;
          }
          result.deleted.push(path);
          await this.noteRemoved(order.id, root, name);
        }
      }
    }

    if (result.deleted.length > 0) {
      this.logger.log(
        `Диск: убрано в Корзину ${result.deleted.length} папок заказов`,
      );
    }
    return result;
  }

  private async noteRemoved(
    orderId: string,
    root: string,
    name: string,
  ): Promise<void> {
    const where = root.split('/').filter(Boolean).pop() ?? root;
    const line = `🗑 Папка «${where}/${name}» убрана с Диска в Корзину (хранится там 30 дней)`;
    try {
      const order = await this.prisma.orderPhoto.findUnique({
        where: { id: orderId },
        select: { note: true },
      });
      if (order?.note?.includes(line)) return;
      await this.prisma.orderPhoto.update({
        where: { id: orderId },
        data: { note: [order?.note?.trim(), line].filter(Boolean).join('\n') },
      });
    } catch (error) {
      this.logger.warn(`Отметку об уборке не записал: ${String(error)}`);
    }
  }
}
