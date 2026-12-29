import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import { PrismaService } from 'src/prisma/prisma.service';
import { MetrikaOrderOutboxService } from 'src/metrika/orders/metrika-order-outbox.service';
import { EnumProductCategory } from 'src/generated/prisma/enums';
import { StickerService } from 'src/order-photo/sticker.service';
import { PartnerTokenGuard } from './partner-token.guard';
import { TechSpecStorageService } from './tech-spec-storage.service';
import { buildPartnerOrderPayload } from './partner-payload';
import { PartnerMarketplaceFilesService } from './partner-marketplace-files.service';
import { PartnerSettingsService } from './partner-settings.service';
import { DtoPartnerStatus } from './dto/partner-status.dto';
import { getTechSpecPathAt } from './tech-spec-paths';
import {
  PARTNER_SETTABLE_STATUSES,
  fromPartnerStatus,
  toPartnerStatus,
} from './partner-status';

/**
 * Публичный API для исполнителя-партнёра. Аутентификация — X-Partner-Token.
 * Партнёр забирает заказ (JSON), ТЗ-фото и стикер по ссылкам из вебхука.
 */
@Controller('partner/orders')
@UseGuards(PartnerTokenGuard)
export class PartnerApiController {
  private readonly publicBaseUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly sticker: StickerService,
    private readonly storage: TechSpecStorageService,
    private readonly settings: PartnerSettingsService,
    private readonly metrikaOutbox: MetrikaOrderOutboxService,
    private readonly marketplaceFiles: PartnerMarketplaceFilesService,
    config: ConfigService,
  ) {
    this.publicBaseUrl = config.get<string>('PUBLIC_BASE_URL') || '';
  }

  /** Полные производственные данные заказа (только футболки + чек). */
  @Get(':idOrder')
  async getOrder(@Param('idOrder') idOrder: string) {
    const order = await this.prisma.orderPhoto.findUnique({
      where: { id: idOrder },
      include: { tshirtItems: true, items: true },
    });
    if (!order || order.productCategory !== EnumProductCategory.TSHIRT) {
      throw new NotFoundException('Заказ не найден');
    }
    const { partnerRateBasisPoints } = await this.settings.get();
    return buildPartnerOrderPayload(
      order,
      this.publicBaseUrl,
      partnerRateBasisPoints,
    );
  }

  /**
   * Партнёр двигает статус заказа: in_progress | ready. «Оплачен»/«новый»/
   * «отправлен» партнёру недоступны — это действия владельца. Мы только
   * записываем статус; обратно партнёру ничего не толкаем (без эха).
   */
  @Patch(':idOrder/status')
  async updateStatus(
    @Param('idOrder') idOrder: string,
    @Body() dto: DtoPartnerStatus,
  ) {
    const status = fromPartnerStatus(dto.status);
    if (!status || !PARTNER_SETTABLE_STATUSES.includes(status)) {
      throw new BadRequestException(
        'Партнёр может ставить только in_progress или ready',
      );
    }
    const order = await this.prisma.orderPhoto.findUnique({
      where: { id: idOrder },
      select: { id: true, status: true, productCategory: true },
    });
    if (!order || order.productCategory !== EnumProductCategory.TSHIRT) {
      throw new NotFoundException('Заказ не найден');
    }
    if (order.status !== status) {
      await this.prisma.$transaction(async (tx) => {
        const history = await tx.statusHistory.create({
          data: {
            orderId: idOrder,
            fromStatus: order.status,
            toStatus: status,
            changedBy: 'partner',
          },
        });
        await tx.orderPhoto.update({
          where: { id: idOrder },
          data: { status, statusChangedAt: new Date() },
        });
        // Обычно ничего не ставит (рабочий → рабочий), но если партнёр
        // двигает отменённый заказ — для Метрики это возврат в работу.
        await this.metrikaOutbox.enqueueTransition(tx, {
          orderId: idOrder,
          fromStatus: order.status,
          toStatus: status,
          statusHistoryId: history.id,
        });
      });
    }
    return { order_number: idOrder, status: toPartnerStatus(status) };
  }

  /** ТЗ-фото (согласованный макет). */
  @Get(':idOrder/techspec-photo')
  async getTechSpecPhoto(
    @Param('idOrder') idOrder: string,
    @Res() res: Response,
  ): Promise<void> {
    await this.streamTechSpecPhoto(idOrder, 0, res);
  }

  /** Конкретный ТЗ-файл из набора, номер начинается с нуля. */
  @Get(':idOrder/techspec-photo/:index')
  async getTechSpecPhotoByIndex(
    @Param('idOrder') idOrder: string,
    @Param('index') indexRaw: string,
    @Res() res: Response,
  ): Promise<void> {
    const index = Number(indexRaw);
    if (!Number.isInteger(index) || index < 0) {
      throw new BadRequestException('Некорректный номер ТЗ-файла');
    }
    await this.streamTechSpecPhoto(idOrder, index, res);
  }

  private async streamTechSpecPhoto(
    idOrder: string,
    index: number,
    res: Response,
  ): Promise<void> {
    const order = await this.prisma.orderPhoto.findUnique({
      where: { id: idOrder },
      select: { techSpecPhotoPath: true, techSpecPhotoPaths: true },
    });
    const filename = getTechSpecPathAt(order, index);
    if (!filename) {
      throw new NotFoundException('ТЗ-фото не прикреплено');
    }
    const { buffer, contentType } = await this.storage.read(filename);
    res.setHeader('Content-Type', contentType);
    res.end(buffer);
  }

  /**
   * Принты заказа с маркетплейса. У заявок «Тз» свои файлы —
   * partner/production-orders/:id/files.
   */
  @Get(':idOrder/files')
  files(@Param('idOrder', ParseUUIDPipe) idOrder: string) {
    return this.marketplaceFiles.files(idOrder);
  }

  @Get(':idOrder/files/:fileId')
  async file(
    @Param('idOrder', ParseUUIDPipe) idOrder: string,
    @Param('fileId') fileId: string,
    @Res() res: Response,
  ): Promise<void> {
    const { buffer, contentType, filename } = await this.marketplaceFiles.file(
      idOrder,
      fileId,
    );
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.end(buffer);
  }

  /** PDF-стикер заказа (58×40 мм). */
  @Get(':idOrder/sticker')
  async getSticker(
    @Param('idOrder') idOrder: string,
    @Res() res: Response,
  ): Promise<void> {
    const { buffer, filename } =
      await this.sticker.generateTshirtSticker(idOrder);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
    res.end(buffer);
  }
}
