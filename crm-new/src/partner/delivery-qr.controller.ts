import {
  BadRequestException,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { Roles } from 'src/auth/decorators/roles.decorator';
import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';
import { RolesGuard } from 'src/auth/guards/roles.guard';
import { EnumProductCategory, EnumRole } from 'src/generated/prisma/enums';
import { PrismaService } from 'src/prisma/prisma.service';
import {
  DELIVERY_QR_MAX_BYTES,
  DeliveryQrStorageService,
} from './delivery-qr-storage.service';

/**
 * Поле «QR доставки Ozon» в заявке исполнителю.
 *
 * Любая запись сюда двигает updatedAt заказа, в каком бы статусе он ни был:
 * по нему портал исполнителя узнаёт, что файлы пора перечитать.
 */
@Controller('order-photo/:idOrder/delivery-qr')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(EnumRole.ADMIN, EnumRole.ORDER_MANAGER)
export class DeliveryQrController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: DeliveryQrStorageService,
  ) {}

  @Post()
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: DELIVERY_QR_MAX_BYTES } }),
  )
  async upload(
    @Param('idOrder') idOrder: string,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('Файл не передан');
    const order = await this.load(idOrder);
    return this.replace(order, await this.storage.save(file.buffer));
  }

  @Get()
  async view(
    @Param('idOrder') idOrder: string,
    @Res() res: Response,
  ): Promise<void> {
    const { deliveryQrFile } = await this.load(idOrder);
    if (!deliveryQrFile) throw new NotFoundException('QR не приложен');
    const { buffer, contentType } = await this.storage.read(deliveryQrFile);
    res.setHeader('Content-Type', contentType);
    res.end(buffer);
  }

  @Delete()
  async remove(@Param('idOrder') idOrder: string) {
    return this.replace(await this.load(idOrder), null);
  }

  /** Прошлый файл стираем последним: сбой записи не оставит заявку без QR. */
  private async replace(
    order: { id: string; deliveryQrFile: string | null },
    deliveryQrFile: string | null,
  ) {
    try {
      await this.prisma.orderPhoto.update({
        where: { id: order.id },
        data: { deliveryQrFile },
      });
    } catch (error) {
      await this.storage.remove(deliveryQrFile);
      throw error;
    }
    await this.storage.remove(order.deliveryQrFile);
    return { deliveryQrFile };
  }

  /** Поле есть только у заявок исполнителю: у заказов Ozon стикер свой. */
  private async load(id: string) {
    const order = await this.prisma.orderPhoto.findFirst({
      where: {
        id,
        productCategory: EnumProductCategory.TSHIRT,
        isMarketplacePrint: false,
      },
      select: { id: true, deliveryQrFile: true },
    });
    if (!order) throw new NotFoundException('Заявка не найдена');
    return order;
  }
}
