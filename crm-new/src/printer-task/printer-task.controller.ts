import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { EnumRole } from 'src/generated/prisma/enums';
import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';
import { RolesGuard } from 'src/auth/guards/roles.guard';
import { Roles } from 'src/auth/decorators/roles.decorator';
import { CurrentUser } from 'src/auth/decorators/current-user.decorator';
import { SiteLeadTokenGuard } from 'src/order-photo/site-lead-token.guard';
import { isGreetingStatus } from 'src/order-photo/client-greeting';
import { ContractorChatService } from './contractor-chat.service';
import { DtoContractorDeal, DtoCreatePrinterTask } from './dto';
import {
  PRINTER_FILE_MAX_BYTES,
  PrinterTaskService,
} from './printer-task.service';

/*
 * Маршруты живут под /order-photo: этот префикс уже проброшен в nginx
 * обоих доменов, а новый пришлось бы дописывать руками на сервере.
 * Все пути из двух и больше частей — с `:idOrder` главного контроллера
 * они не пересекаются.
 */

/** Кнопка в карточке заказа: владелец и менеджер. */
@Controller('order-photo')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(EnumRole.ADMIN, EnumRole.ORDER_MANAGER)
export class PrinterTaskController {
  constructor(
    private readonly tasks: PrinterTaskService,
    private readonly chat: ContractorChatService,
  ) {}

  @Get('printer-task/order/:idOrder')
  overview(@Param('idOrder') idOrder: string) {
    return this.tasks.overview(idOrder);
  }

  @Post('printer-task/order/:idOrder')
  create(@Param('idOrder') idOrder: string, @Body() dto: DtoCreatePrinterTask) {
    return this.tasks.createDraft(
      idOrder,
      dto.text ?? '',
      dto.details,
      dto.withFolder,
      dto.channel,
    );
  }

  /** Заказ уже в беседе: сколько взять с клиента, доставка подрядчику. */
  @Patch('printer-task/order/:idOrder/deal')
  patchDeal(@Param('idOrder') idOrder: string, @Body() dto: DtoContractorDeal) {
    return this.chat.patchDeal(idOrder, dto);
  }

  /** Папка заказа в «4холсты» на Яндекс.Диске: есть ли и что внутри. */
  @Get('printer-task/order/:idOrder/folder')
  folder(@Param('idOrder') idOrder: string) {
    return this.tasks.folder(idOrder);
  }

  /** Открыть папку по ссылке — для «Скопировать текст». */
  @Post('printer-task/order/:idOrder/folder-link')
  @HttpCode(200)
  folderLink(@Param('idOrder') idOrder: string) {
    return this.tasks.folderLink(idOrder);
  }

  @Post('printer-task/:taskId/file')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: PRINTER_FILE_MAX_BYTES } }),
  )
  addFile(
    @Param('taskId') taskId: string,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('Файл не передан');
    return this.tasks.addFile(taskId, file);
  }

  @Post('printer-task/:taskId/submit')
  @HttpCode(200)
  submit(
    @Param('taskId') taskId: string,
    @CurrentUser() me: { id: string; role: EnumRole },
  ) {
    return this.tasks.submit(taskId, me);
  }
}

/** Очередь для greeter: машинный токен и подпись, как у счетов. */
@Controller('order-photo')
@UseGuards(SiteLeadTokenGuard)
export class PrinterTaskQueueController {
  constructor(private readonly tasks: PrinterTaskService) {}

  @Get('printer-queue/pending')
  async pending(@Query('limit') limit?: string) {
    const parsed = Number.parseInt(limit ?? '1', 10);
    return {
      items: await this.tasks.pending(Number.isFinite(parsed) ? parsed : 1),
    };
  }

  @Get('printer-queue/file/:taskId/:index')
  async file(
    @Param('taskId') taskId: string,
    @Param('index') index: string,
    @Res() res: Response,
  ) {
    const { full } = await this.tasks.filePath(taskId, Number(index));
    res.sendFile(full);
  }

  @Post('printer-queue/mark')
  @HttpCode(200)
  async mark(@Body() body: { id?: string; status?: string }) {
    const id = (body.id ?? '').trim();
    const status = (body.status ?? '').trim();
    if (!id) throw new BadRequestException('Не указано задание.');
    if (!isGreetingStatus(status)) {
      throw new BadRequestException(`Неизвестный итог: ${status}`);
    }
    await this.tasks.mark(id, status);
    return { ok: true };
  }
}
