import { Injectable, NotFoundException } from '@nestjs/common';
import { ApprovalStorageService } from 'src/approval/approval-storage.service';
import { ONLY_MARKETPLACE_TSHIRT } from 'src/order-photo/marketplace-tshirt';
import { PrismaService } from 'src/prisma/prisma.service';
import type { PartnerFile } from './partner-production.service';
import { describePrint, readPrintPng } from './print-file';
import {
  productionOrderSelect,
  productionPrints,
  type ProductionPrint,
} from './production-order';

const marketplaceOrderSelect = {
  id: true,
  numberOrder: true,
  partnerTgMessageId: true,
  tshirtItems: productionOrderSelect.tshirtItems,
  approvals: productionOrderSelect.approvals,
};

/**
 * Принты заказов с маркетплейса для портала исполнителя.
 *
 * Лист согласования портал берёт отдельно, по номеру отправления. Здесь
 * только то, чем печатают: PNG в том виде, в каком его загрузили в CRM.
 */
@Injectable()
export class PartnerMarketplaceFilesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: ApprovalStorageService,
  ) {}

  async files(id: string) {
    const { order, prints } = await this.load(id);
    const files = await Promise.all(
      prints.map((print) => {
        const fileId = printFileId(print);
        return describePrint(this.storage, print, {
          id: fileId,
          url: `/partner/orders/${order.id}/files/${fileId}`,
        });
      }),
    );
    return {
      id: order.id,
      number: order.numberOrder,
      files: files.filter((file) => file !== null),
    };
  }

  async file(id: string, fileId: string): Promise<PartnerFile> {
    const { order, prints } = await this.load(id);
    const print = prints.find((one) => printFileId(one) === fileId);
    if (!print) throw new NotFoundException('Файл не найден');
    return {
      buffer: await readPrintPng(this.storage, print),
      contentType: 'image/png',
      filename: `${order.numberOrder}-${fileId}.png`,
    };
  }

  /**
   * Пока заказ не отправили исполнителю, принтов нет: макет ещё может быть
   * на согласовании у клиента, и печатать по нему нельзя.
   */
  private async load(id: string) {
    const order = await this.prisma.orderPhoto.findFirst({
      where: { ...ONLY_MARKETPLACE_TSHIRT, id },
      select: marketplaceOrderSelect,
    });
    if (!order) throw new NotFoundException('Заказ не найден');
    return {
      order,
      prints: order.partnerTgMessageId === null ? [] : productionPrints(order),
    };
  }
}

/**
 * В id — номер самого файла, а не макета: принт меняют и в готовом макете,
 * а портал не должен напечатать прежний, уже скачанный.
 */
function printFileId({ side, state }: ProductionPrint): string {
  const file = state.printFile.replace(/^print-/, '').replace(/\.\w+$/, '');
  return `print-${file}-${side.toLowerCase()}`;
}
