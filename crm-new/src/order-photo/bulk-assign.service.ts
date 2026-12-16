import {
  BadRequestException,
  HttpException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { bulkAssignBlocker, type BulkAssignResult } from './bulk-assign';
import { OrderPhotoService } from './order-photo.service';

/** Пачка «Назначить исполнителя» — правила и почему в bulk-assign.ts. */
@Injectable()
export class BulkAssignService {
  private readonly logger = new Logger(BulkAssignService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrderPhotoService,
  ) {}

  async assign(
    ids: string[],
    executorId: string,
    adminId: string,
  ): Promise<BulkAssignResult> {
    // Один ответ на всю пачку, а не одинаковая ошибка у каждого заказа.
    const executor = await this.prisma.user.findUnique({
      where: { id: executorId },
      select: { isActive: true },
    });
    if (!executor?.isActive) {
      throw new BadRequestException('Исполнитель не найден или отключён');
    }

    const results: BulkAssignResult['results'] = [];
    const assigned: string[] = [];
    for (const id of new Set(ids)) {
      // Читаем прямо перед назначением: пока пачка идёт, заказ мог
      // назначить кто-то другой из карточки.
      const order = await this.prisma.orderPhoto.findUnique({
        where: { id },
        select: {
          numberOrder: true,
          productCategory: true,
          status: true,
          executorId: true,
        },
      });
      const numberOrder = order?.numberOrder ?? null;
      const blocker = order ? bulkAssignBlocker(order) : 'Заказ не найден.';
      if (blocker) {
        results.push({ id, numberOrder, ok: false, error: blocker });
        continue;
      }
      try {
        await this.orders.assignExecutor(id, { executorId }, adminId, {
          notify: false,
        });
        assigned.push(id);
        results.push({ id, numberOrder, ok: true });
      } catch (e) {
        const known = e instanceof HttpException;
        if (!known) {
          this.logger.error(`Пачка «Назначить»: заказ ${numberOrder}`, e);
        }
        results.push({
          id,
          numberOrder,
          ok: false,
          error: known
            ? e.message
            : 'Не удалось назначить — попробуйте из карточки заказа.',
        });
      }
    }

    // Ответа Telegram не ждём: назначение уже записано.
    void this.orders
      .notifyAssigned(assigned, executorId)
      .catch((e) => this.logger.error('Пачка «Назначить»: уведомление', e));

    return {
      results,
      assigned: assigned.length,
      failed: results.length - assigned.length,
    };
  }
}
