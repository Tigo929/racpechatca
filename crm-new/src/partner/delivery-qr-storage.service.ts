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
export const DELIVERY_QR_MAX_BYTES = 30 * 1024 * 1024;

const EXTENSION: Record<string, string> = {
  jpeg: 'jpg',
  png: 'png',
  webp: 'webp',
};
const CONTENT_TYPE: Record<string, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  pdf: 'application/pdf',
};
const FILE_RE = /^qr-[0-9a-f-]{36}\.(jpg|png|webp|pdf)$/;

/** Тип файла по имени, которое дал ему сервер. */
export function deliveryQrContentType(filename: string): string {
  return CONTENT_TYPE[filename.split('.').pop() ?? ''];
}

/**
 * QR доставки Ozon к заявке исполнителя.
 *
 * Храним байт в байт: код сканируют на пункте приёма, и пережатие или
 * уменьшение, как у ТЗ-файлов, может сделать его нечитаемым.
 */
@Injectable()
export class DeliveryQrStorageService {
  private readonly dir: string;

  constructor(config: ConfigService) {
    this.dir = path.join(
      config.get<string>('UPLOAD_DIR') || path.join(process.cwd(), 'uploads'),
      'delivery-qr',
    );
  }

  async save(buffer: Buffer): Promise<string> {
    const filename = `qr-${randomUUID()}.${await this.extension(buffer)}`;
    await fs.mkdir(this.dir, { recursive: true });
    await fs.writeFile(path.join(this.dir, filename), buffer);
    return filename;
  }

  /** По содержимому: имя и тип из браузера бывают не те, что внутри. */
  private async extension(buffer: Buffer): Promise<string> {
    if (buffer.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
    const meta = await sharp(buffer)
      .metadata()
      .catch(() => null);
    const extension = meta?.format && EXTENSION[meta.format];
    if (!extension) {
      throw new BadRequestException(
        'Файл не подошёл — нужен PNG, JPG, WEBP или PDF',
      );
    }
    return extension;
  }

  async read(
    filename: string,
  ): Promise<{ buffer: Buffer; contentType: string }> {
    if (!FILE_RE.test(filename)) throw new NotFoundException('QR не найден');
    try {
      return {
        buffer: await fs.readFile(path.join(this.dir, filename)),
        contentType: deliveryQrContentType(filename),
      };
    } catch {
      throw new NotFoundException('QR не найден');
    }
  }

  /** Молча: отсутствие файла при замене — не ошибка. */
  async remove(filename: string | null): Promise<void> {
    if (!filename || !FILE_RE.test(filename)) return;
    await fs.unlink(path.join(this.dir, filename)).catch(() => undefined);
  }
}
