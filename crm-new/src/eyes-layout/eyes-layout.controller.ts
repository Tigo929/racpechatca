import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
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
import { Roles } from 'src/auth/decorators/roles.decorator';
import { JwtAuthGuard } from 'src/auth/guards/jwt-auth.guard';
import { RolesGuard } from 'src/auth/guards/roles.guard';
import { EnumRole } from 'src/generated/prisma/enums';
import {
  DtoCreateEyesLayout,
  DtoUpdateEyesLayout,
} from './dto/eyes-layout.dto';
import {
  EYES_PHOTO_MAX_BYTES,
  EyesLayoutStorageService,
} from './eyes-layout-storage.service';
import { EyesLayoutService } from './eyes-layout.service';

/**
 * Редактор макетов «Глаза» и «Папа» в карточке заказа.
 *
 * Адрес начинается с order-photo намеренно: nginx домена сайта пропускает
 * на CRM только известные начала, и это — одно из них.
 */
@Controller('order-photo-eyes')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(EnumRole.ADMIN, EnumRole.ORDER_MANAGER)
export class EyesLayoutController {
  constructor(
    private readonly layouts: EyesLayoutService,
    private readonly storage: EyesLayoutStorageService,
  ) {}

  @Get()
  list(@Query('orderId', ParseUUIDPipe) orderId: string) {
    return this.layouts.list(orderId);
  }

  /** Файл шрифта: редактор превращает буквы в кривые прямо в браузере. */
  @Get('fonts/:weight')
  async font(
    @Param('weight') weight: string,
    @Res() res: Response,
  ): Promise<void> {
    const buffer = await this.storage.readFont(weight);
    res.setHeader('Content-Type', 'font/ttf');
    res.setHeader('Cache-Control', 'private, max-age=604800');
    res.end(buffer);
  }

  @Post()
  create(@Body() dto: DtoCreateEyesLayout) {
    return this.layouts.create(dto);
  }

  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DtoUpdateEyesLayout,
  ) {
    return this.layouts.update(id, dto);
  }

  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.layouts.remove(id);
  }

  @Post(':id/photo')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: EYES_PHOTO_MAX_BYTES } }),
  )
  uploadPhoto(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('Файл не передан');
    return this.layouts.setPhoto(id, file.buffer);
  }

  /** Ещё одно фото в макет «Папа»: букв четыре, и у каждой своё. */
  @Post(':id/photos')
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: EYES_PHOTO_MAX_BYTES } }),
  )
  addPhoto(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('Файл не передан');
    return this.layouts.addPhoto(id, file.buffer);
  }

  @Get(':id/photos/:photoId')
  async letterPhoto(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('photoId', ParseUUIDPipe) photoId: string,
    @Res() res: Response,
  ): Promise<void> {
    const { buffer, contentType } = await this.layouts.readLetterPhoto(
      id,
      photoId,
    );
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'private, max-age=600');
    res.end(buffer);
  }

  @Get(':id/photo')
  async photo(
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ): Promise<void> {
    const { buffer, contentType } = await this.layouts.readPhoto(id);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'private, max-age=600');
    res.end(buffer);
  }
}
