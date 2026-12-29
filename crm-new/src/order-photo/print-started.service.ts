import { Injectable, NotFoundException } from '@nestjs/common';
import { EnumRole, EnumStatus } from 'src/generated/prisma/enums';
import { PrismaService } from 'src/prisma/prisma.service';
import { OrderPhotoService } from './order-photo.service';
import { printStartsWork } from './print-started';

/** Правила — в print-started.ts. */
@Injectable()
export class PrintStartedService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrderPhotoService,
  ) {}

  async started(
    numberOrder: string,
  ): Promise<{ changed: boolean; status: string }> {
    const order = await this.prisma.orderPhoto.findUnique({
      where: { numberOrder },
      select: { id: true, status: true, productCategory: true },
    });
    if (!order) throw new NotFoundException('Заказ не найден');
    if (!printStartsWork(order)) {
      return { changed: false, status: order.status };
    }
    // Тем же методом, что и кнопка в карточке: история, срок, предоплата.
    await this.orders.updateStatusOrder(
      order.id,
      { status: EnumStatus.IN_PROGRESS },
      'print-utility',
      EnumRole.ADMIN,
      { automatic: true },
    );
    return { changed: true, status: EnumStatus.IN_PROGRESS };
  }
}
