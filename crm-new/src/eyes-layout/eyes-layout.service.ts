import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from 'src/generated/prisma/client';
import { PrismaService } from 'src/prisma/prisma.service';
import type {
  DtoCreateEyesLayout,
  DtoUpdateEyesLayout,
} from './dto/eyes-layout.dto';
import { EyesLayoutStorageService } from './eyes-layout-storage.service';

/** Раскладка — десяток чисел и три строки. Больше — значит прислали не её. */
const MAX_STATE_BYTES = 20_000;

@Injectable()
export class EyesLayoutService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: EyesLayoutStorageService,
  ) {}

  list(orderId: string) {
    return this.prisma.eyesLayout.findMany({
      where: { orderId },
      orderBy: { createdAt: 'asc' },
    });
  }

  async create(dto: DtoCreateEyesLayout) {
    const order = await this.prisma.orderPhoto.findUnique({
      where: { id: dto.orderId },
      select: { tshirtItems: { select: { id: true } } },
    });
    if (!order) throw new NotFoundException('Заказ не найден');
    if (dto.itemId && !order.tshirtItems.some((i) => i.id === dto.itemId)) {
      throw new BadRequestException('Позиция не принадлежит этому заказу');
    }
    return this.prisma.eyesLayout.create({
      data: { orderId: dto.orderId, itemId: dto.itemId ?? null },
    });
  }

  async update(id: string, dto: DtoUpdateEyesLayout) {
    if (JSON.stringify(dto.state).length > MAX_STATE_BYTES) {
      throw new BadRequestException('Макет слишком большой — сократите текст');
    }
    await this.load(id);
    return this.prisma.eyesLayout.update({
      where: { id },
      data: { state: dto.state as Prisma.InputJsonObject },
    });
  }

  async remove(id: string) {
    const layout = await this.load(id);
    await this.prisma.eyesLayout.delete({ where: { id } });
    await this.storage.removePhoto(layout.photoFile);
    return { id };
  }

  /**
   * Замена фото. Прежний файл убираем только после записи новой ссылки:
   * сорвётся запись — макет останется со старым снимком, а не без него.
   */
  async setPhoto(id: string, buffer: Buffer) {
    const layout = await this.load(id);
    const saved = await this.storage.savePhoto(buffer);
    const updated = await this.prisma.eyesLayout.update({
      where: { id },
      data: {
        photoFile: saved.filename,
        photoWidth: saved.width,
        photoHeight: saved.height,
      },
    });
    await this.storage.removePhoto(layout.photoFile);
    return updated;
  }

  async readPhoto(id: string) {
    const { photoFile } = await this.load(id);
    if (!photoFile) throw new NotFoundException('Фото ещё не загружено');
    return this.storage.readPhoto(photoFile);
  }

  private async load(id: string) {
    const layout = await this.prisma.eyesLayout.findUnique({ where: { id } });
    if (!layout) throw new NotFoundException('Макет не найден');
    return layout;
  }
}
