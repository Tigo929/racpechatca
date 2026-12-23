import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import sharp from 'sharp';

/** Приёмный лимит: столько же пропускает nginx фронтенда. */
export const EYES_PHOTO_MAX_BYTES = 30 * 1024 * 1024;

/** Форматы, которые умеет показать браузер: макет собирается в нём. */
const EXTENSION: Record<string, string> = {
  jpeg: 'jpg',
  png: 'png',
  webp: 'webp',
};
const CONTENT_TYPE: Record<string, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};
const PHOTO_FILE_RE = /^photo-[0-9a-f-]{36}\.(jpg|png|webp)$/;

/** Начертания PF Adamant Sans Pro, которыми набирают макет. */
export const EYES_FONT_WEIGHTS = [
  'Thin',
  'Light',
  'Regular',
  'Medium',
  'SemiBold',
  'Bold',
  'XBold',
  'Black',
] as const;

/**
 * Фото и шрифты макетов «Глаза» и «Папа».
 *
 * Фото храним как прислали, без пережатия: из него вырезают узкую полосу
 * с глазами и увеличивают до 28 см, и любая потеря качества видна.
 *
 * Шрифты лежат на диске сервера (UPLOAD_DIR/fonts/pf-adamant), а не в
 * репозитории: шрифт платный, а репозиторий открытый.
 */
@Injectable()
export class EyesLayoutStorageService {
  private readonly photoDir: string;
  private readonly fontDir: string;

  constructor(config: ConfigService) {
    const base =
      config.get<string>('UPLOAD_DIR') || path.join(process.cwd(), 'uploads');
    this.photoDir = path.join(base, 'eyes');
    this.fontDir = path.join(base, 'fonts', 'pf-adamant');
  }

  async savePhoto(
    buffer: Buffer,
  ): Promise<{ filename: string; width: number; height: number }> {
    /*
     * Формат узнаём по содержимому, а не по имени: из мессенджеров
     * приходят «.jpg», внутри которых WEBP или HEIC.
     */
    const meta = await sharp(buffer)
      .metadata()
      .catch(() => null);
    const extension = meta?.format ? EXTENSION[meta.format] : undefined;
    if (!meta?.width || !meta.height || !extension) {
      throw new BadRequestException(
        'Фото не открылось — нужен JPG, PNG или WEBP. Снимок с айфона в формате HEIC сначала сохраните в JPG.',
      );
    }
    const filename = `photo-${randomUUID()}.${extension}`;
    await fs.mkdir(this.photoDir, { recursive: true });
    await fs.writeFile(path.join(this.photoDir, filename), buffer);

    // Браузер показывает снимок уже повёрнутым по EXIF — размер отдаём такой же.
    const turned = (meta.orientation ?? 1) >= 5;
    return {
      filename,
      width: turned ? meta.height : meta.width,
      height: turned ? meta.width : meta.height,
    };
  }

  async readPhoto(
    filename: string,
  ): Promise<{ buffer: Buffer; contentType: string }> {
    const safe = path.basename(filename);
    const match = PHOTO_FILE_RE.exec(safe);
    if (!match) throw new NotFoundException('Фото не найдено');
    try {
      return {
        buffer: await fs.readFile(path.join(this.photoDir, safe)),
        contentType: CONTENT_TYPE[match[1]],
      };
    } catch {
      throw new NotFoundException('Фото не найдено');
    }
  }

  /** Молча: отсутствие файла при замене — не ошибка. */
  async removePhoto(filename: string | null | undefined): Promise<void> {
    if (!filename || !PHOTO_FILE_RE.test(path.basename(filename))) return;
    await fs
      .unlink(path.join(this.photoDir, path.basename(filename)))
      .catch(() => undefined);
  }

  async readFont(weight: string): Promise<Buffer> {
    const known = EYES_FONT_WEIGHTS.find((name) => name === weight);
    if (!known) throw new NotFoundException('Такого начертания нет');
    try {
      return await fs.readFile(path.join(this.fontDir, `${known}.ttf`));
    } catch {
      throw new NotFoundException(
        `Шрифт PF Adamant Sans Pro ${known} не загружен на сервер`,
      );
    }
  }
}
