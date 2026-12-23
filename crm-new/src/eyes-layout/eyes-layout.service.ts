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

/**
 * Сколько фото держим у макета с буквами. Букв четыре, остальное — снимки,
 * которые заменили: без них не сработало бы «Отменить».
 */
const MAX_PHOTOS = 16;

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
      data: {
        orderId: dto.orderId,
        itemId: dto.itemId ?? null,
        kind: dto.kind ?? 'eyes',
      },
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
    const photos = await this.prisma.eyesLayoutPhoto.findMany({
      where: { layoutId: id },
      select: { file: true },
    });
    await this.prisma.eyesLayout.delete({ where: { id } });
    for (const file of [layout.photoFile, ...photos.map((p) => p.file)]) {
      await this.storage.removePhoto(file);
    }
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

  /**
   * Добавляет фото к макету с буквами. В какую букву оно встанет, решает
   * редактор: так четыре снимка грузятся разом и не мешают друг другу,
   * а поменять их местами можно без новой загрузки.
   */
  async addPhoto(id: string, buffer: Buffer) {
    const layout = await this.load(id);
    const saved = await this.storage.savePhoto(buffer);
    const photo = await this.prisma.eyesLayoutPhoto.create({
      data: {
        layoutId: id,
        file: saved.filename,
        width: saved.width,
        height: saved.height,
      },
      select: { id: true, width: true, height: true },
    });
    await this.dropReplaced(id, JSON.stringify(layout.state ?? {}), photo.id);
    return photo;
  }

  async readLetterPhoto(id: string, photoId: string) {
    const photo = await this.prisma.eyesLayoutPhoto.findFirst({
      where: { id: photoId, layoutId: id },
      select: { file: true },
    });
    if (!photo) throw new NotFoundException('Фото не найдено');
    return this.storage.readPhoto(photo.file);
  }

  /** Старые заменённые снимки. Те, что стоят в буквах, не трогаем. */
  private async dropReplaced(id: string, state: string, added: string) {
    const all = await this.prisma.eyesLayoutPhoto.findMany({
      where: { layoutId: id },
      select: { id: true, file: true },
      orderBy: { createdAt: 'asc' },
    });
    const extra = all
      .filter((p) => p.id !== added && !state.includes(p.id))
      .slice(0, Math.max(0, all.length - MAX_PHOTOS));
    if (extra.length === 0) return;
    await this.prisma.eyesLayoutPhoto.deleteMany({
      where: { id: { in: extra.map((p) => p.id) } },
    });
    for (const p of extra) await this.storage.removePhoto(p.file);
  }

  private async load(id: string) {
    const layout = await this.prisma.eyesLayout.findUnique({ where: { id } });
    if (!layout) throw new NotFoundException('Макет не найден');
    return layout;
  }
}
