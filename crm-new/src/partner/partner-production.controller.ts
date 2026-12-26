import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  DtoProductionOrders,
  DtoProductionStatus,
} from './dto/production-order.dto';
import { PartnerProductionService } from './partner-production.service';
import { PartnerTokenGuard } from './partner-token.guard';

/**
 * Заявки для портала исполнителя: те же, что бот присылает
 * в тему «Тз». Описание для его разработчика — docs/partner-integration.md.
 */
@Controller('partner/production-orders')
@UseGuards(PartnerTokenGuard)
export class PartnerProductionController {
  constructor(private readonly production: PartnerProductionService) {}

  @Get()
  list(@Query() query: DtoProductionOrders) {
    return this.production.list(query);
  }

  @Get(':id/files')
  files(@Param('id', ParseUUIDPipe) id: string) {
    return this.production.files(id);
  }

  @Get(':id/files/:fileId')
  async file(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId') fileId: string,
    @Res() res: Response,
  ): Promise<void> {
    const { buffer, contentType, filename } = await this.production.file(
      id,
      fileId,
    );
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.end(buffer);
  }

  @Post(':id/status')
  @HttpCode(200)
  setStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DtoProductionStatus,
  ) {
    return this.production.setStatus(id, dto.status);
  }
}
