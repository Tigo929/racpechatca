import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import * as os from 'node:os';
import * as path from 'node:path';
import * as fs from 'node:fs/promises';
import sharp from 'sharp';
import {
  PdfRasterService,
  PdfRasterUnavailableError,
} from 'src/marketplace/image-cards/pdf-raster.service';

/**
 * Файлы раздела «Согласование» на диске сервера.
 *
 * Отдельно от TechSpecStorageService: там производственный макет, который
 * уходит партнёру как есть, здесь — исходники для отрисовки мокапа. Общее у
 * них только то, что имя файла всегда придумывает сервер: пользовательское имя
 * хранится рядом, в состоянии согласования, и на диск не попадает никогда.
 *
 * Каталоги внутри UPLOAD_DIR:
 *   mockups/   — фотографии футболок (по одной на шаблон);
 *   approvals/ — загруженные принты и готовые листы согласования.
 */

const ALLOWED_IMAGE: Record<string, true> = {
  'image/png': true,
  'image/jpeg': true,
  'image/webp': true,
};

/**
 * Принт можно принести и вектором.
 *
 * Макеты приходят от дизайнеров в PDF, и до сих пор их приходилось вручную
 * пересохранять в PNG ради загрузки — лишний шаг на каждом заказе, да ещё
 * и с потерей качества, если экспорт сделан на глаз.
 *
 * Принимаем PDF и сразу рисуем из него картинку: дальше по системе идёт
 * обычный растр, поэтому редактор, лист согласования и отправка клиенту
 * работают без изменений.
 */
const ALLOWED_PRINT: Record<string, true> = {
  ...ALLOWED_IMAGE,
  'application/pdf': true,
};

/** Приёмный лимит: столько же пропускает nginx фронтенда (client_max_body_size 30m). */
export const APPROVAL_MAX_BYTES = 30 * 1024 * 1024;

/**
 * Потолок хранимой копии принта. Исходник бывает и 8000 px, но лист
 * согласования — картинка шириной ~1650 px: держать больше 4000 незачем.
 * Разрешение оригинала при этом запоминается отдельно и именно по нему
 * считается DPI — качество оценивается по файлу, который уйдёт в печать,
 * а не по нашей уменьшенной копии.
 */
const PRINT_MAX_DIMENSION = 4000;
const PRINT_WEBP_QUALITY = 92;

/** Фотография мокапа: фон листа, крупнее 3000 px не нужен. */
const MOCKUP_MAX_DIMENSION = 3000;
const MOCKUP_WEBP_QUALITY = 90;

const PRINT_FILE_RE = /^print-[0-9a-f-]{36}\.webp$/;

/**
 * Исходник принта лежит рядом с копией под тем же номером:
 * print-<номер>.webp — для листа, source-<номер>.<ext> — то, что загрузили.
 * Копия сжата и не крупнее 4000 px, а исполнителю для печати нужен файл
 * как есть. У принтов, загруженных до 26.12.2026, исходника нет.
 */
const SOURCE_EXTENSION: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

function sourceName(printFile: string, ext: string): string {
  return printFile.replace(/^print-/, 'source-').replace(/\.webp$/, `.${ext}`);
}
const MOCKUP_FILE_RE = /^mockup-[0-9a-f-]{36}\.webp$/;
const SHEET_FILE_RE = /^approval-[0-9a-f-]{36}-v\d+\.png$/;

export interface UploadedImage {
  buffer: Buffer;
  mimetype: string;
  size: number;
  originalname?: string;
}

/** Принт для печати. original — файл, который загрузили, а не сжатая копия. */
export interface PrintSource {
  buffer: Buffer;
  original: boolean;
}

export interface SavedImage {
  filename: string;
  /** Разрешение исходника — до нашего уменьшения. */
  sourceWidth: number;
  sourceHeight: number;
  /** Разрешение сохранённой копии — по нему рисуется лист. */
  width: number;
  height: number;
  /**
   * Настоящий размер макета в миллиметрах, если файл его называет.
   *
   * У PDF это размер страницы, у картинки — разрешение в DPI вместе с
   * числом пикселей. Это физический размер будущего отпечатка, а не
   * «размер картинки»: к тому, в каком масштабе мы потом растрируем или
   * уменьшаем файл, он отношения не имеет.
   *
   * Пусто — файл о своём размере не сообщает (обычный PNG из редактора
   * без указанного DPI). Тогда размер остаётся прежним и задаётся руками.
   */
  sourceWidthMm?: number;
  sourceHeightMm?: number;
}

/**
 * DPI, которое ставят по умолчанию, когда настоящее неизвестно.
 *
 * sharp возвращает 72 и для файла без записи о разрешении, и для файла,
 * где честно записано 72. Отличить их нельзя, поэтому такому значению не
 * верим: ошибиться в размере молча хуже, чем попросить указать его руками.
 */
const UNSET_DENSITY_DPI = 72;
const MM_PER_INCH = 25.4;

@Injectable()
export class ApprovalStorageService {
  private readonly mockupDir: string;
  private readonly approvalDir: string;

  constructor(
    config: ConfigService,
    private readonly pdf: PdfRasterService,
  ) {
    const base =
      config.get<string>('UPLOAD_DIR') || path.join(process.cwd(), 'uploads');
    this.mockupDir = path.join(base, 'mockups');
    this.approvalDir = path.join(base, 'approvals');
  }

  /**
   * Сохраняет принт. Приводим к WebP: формат держит прозрачность (без неё
   * принт лёг бы на футболку белым прямоугольником) и весит заметно меньше PNG.
   */
  async savePrint(file: UploadedImage): Promise<SavedImage> {
    this.validate(file, ALLOWED_PRINT, 'PNG, JPEG, WEBP или PDF');
    /*
     * Настоящий размер спрашиваем у исходного файла, до растеризации и
     * уменьшения. После них в пикселях остаётся наш масштаб, а не размер
     * отпечатка, и восстановить его будет уже не из чего.
     */
    const declared = await this.sourceSizeMm(file);
    const source = await this.rasterIfPdf(file);
    const filename = `print-${randomUUID()}.webp`;
    const saved = await this.convert(
      source,
      path.join(this.approvalDir, filename),
      PRINT_MAX_DIMENSION,
      PRINT_WEBP_QUALITY,
      true,
    );
    await fs.writeFile(
      path.join(
        this.approvalDir,
        sourceName(filename, SOURCE_EXTENSION[source.mimetype]),
      ),
      source.buffer,
    );
    return { filename, ...saved, ...declared };
  }

  /**
   * Размер исходника в миллиметрах, если файл его называет.
   *
   * У PDF спрашиваем размер страницы: для макета, который идёт в печать,
   * это и есть размер отпечатка. У картинки считаем из DPI — но только
   * когда разрешение указано осознанно (см. UNSET_DENSITY_DPI).
   */
  private async sourceSizeMm(
    file: UploadedImage,
  ): Promise<{ sourceWidthMm?: number; sourceHeightMm?: number }> {
    if (file.mimetype === 'application/pdf') {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'approval-size-'));
      const pdfPath = path.join(dir, 'source.pdf');
      try {
        await fs.writeFile(pdfPath, file.buffer);
        const page = await this.pdf.pageSizeMm(pdfPath);
        if (!page) return {};
        return { sourceWidthMm: page.widthMm, sourceHeightMm: page.heightMm };
      } catch {
        return {};
      } finally {
        await fs
          .rm(dir, { recursive: true, force: true })
          .catch(() => undefined);
      }
    }

    try {
      const meta = await sharp(file.buffer).metadata();
      const density = meta.density ?? 0;
      if (!density || density === UNSET_DENSITY_DPI) return {};
      const turned = meta.orientation && meta.orientation >= 5;
      const widthPx = (turned ? meta.height : meta.width) ?? 0;
      const heightPx = (turned ? meta.width : meta.height) ?? 0;
      if (widthPx <= 0 || heightPx <= 0) return {};
      const toMm = (px: number) =>
        Math.round((px / density) * MM_PER_INCH * 10) / 10;
      return { sourceWidthMm: toMm(widthPx), sourceHeightMm: toMm(heightPx) };
    } catch {
      return {};
    }
  }

  /**
   * PDF → картинка. Всё остальное отдаём как есть.
   *
   * Рисуем первую страницу с прозрачным фоном и длинной стороной под наш
   * же потолок хранения: у вектора «своего» разрешения нет, и качество
   * ограничивает не файл, а то, в каком размере мы его растрируем.
   *
   * Временные файлы живут в системной папке и удаляются в любом случае:
   * Poppler работает с путями, а не с потоком, и оставлять за собой мусор
   * на диске сервера нельзя.
   */
  private async rasterIfPdf(file: UploadedImage): Promise<UploadedImage> {
    if (file.mimetype !== 'application/pdf') return file;

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'approval-pdf-'));
    const pdfPath = path.join(dir, 'source.pdf');
    const pngPath = path.join(dir, 'page.png');
    try {
      await fs.writeFile(pdfPath, file.buffer);
      await this.pdf.rasterizeFirstPage(pdfPath, pngPath, PRINT_MAX_DIMENSION);
      const buffer = await fs.readFile(pngPath);
      return {
        buffer,
        mimetype: 'image/png',
        size: buffer.length,
        originalname: file.originalname,
      };
    } catch (error) {
      if (error instanceof PdfRasterUnavailableError) {
        throw new BadRequestException(error.message);
      }
      throw new BadRequestException(
        `Не удалось прочитать PDF: ${(error as Error).message}`,
      );
    } finally {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /** Сохраняет фотографию мокапа под конкретный шаблон, заменяя прошлую. */
  async saveMockup(file: UploadedImage): Promise<SavedImage> {
    this.validate(file);
    const filename = `mockup-${randomUUID()}.webp`;
    const saved = await this.convert(
      file,
      path.join(this.mockupDir, filename),
      MOCKUP_MAX_DIMENSION,
      MOCKUP_WEBP_QUALITY,
      false,
    );
    return { filename, ...saved };
  }

  /** Записывает готовый лист согласования и возвращает его имя. */
  async saveSheet(
    approvalId: string,
    version: number,
    png: Buffer,
  ): Promise<string> {
    const filename = `approval-${approvalId}-v${version}.png`;
    await fs.mkdir(this.approvalDir, { recursive: true });
    await fs.writeFile(path.join(this.approvalDir, filename), png);
    return filename;
  }

  /**
   * Делает независимую копию принта под новую версию согласования.
   *
   * Именно копию, а не ссылку на тот же файл: версии живут отдельными
   * жизнями, и удаление одной не должно оставлять другую без картинки.
   * Файлы принтов маленькие, так что дублирование дешевле путаницы.
   */
  async copyPrint(filename: string | null | undefined): Promise<string | null> {
    if (!filename) return null;
    const source = path.basename(filename);
    if (!PRINT_FILE_RE.test(source)) return null;
    const target = `print-${randomUUID()}.webp`;
    try {
      await fs.copyFile(
        path.join(this.approvalDir, source),
        path.join(this.approvalDir, target),
      );
    } catch {
      return null;
    }
    // Исходник есть не у всех: у старых принтов хранится только копия.
    for (const ext of Object.values(SOURCE_EXTENSION)) {
      await fs
        .copyFile(
          path.join(this.approvalDir, sourceName(source, ext)),
          path.join(this.approvalDir, sourceName(target, ext)),
        )
        .catch(() => undefined);
    }
    return target;
  }

  /** Принт в лучшем качестве, какое есть: исходник, а без него — копия. */
  async readPrintSource(filename: string): Promise<PrintSource> {
    const safe = path.basename(filename);
    if (PRINT_FILE_RE.test(safe)) {
      for (const ext of Object.values(SOURCE_EXTENSION)) {
        const buffer = await fs
          .readFile(path.join(this.approvalDir, sourceName(safe, ext)))
          .catch(() => null);
        if (buffer) return { buffer, original: true };
      }
    }
    return { buffer: await this.readPrint(filename), original: false };
  }

  readPrint(filename: string): Promise<Buffer> {
    return this.read(
      this.approvalDir,
      filename,
      PRINT_FILE_RE,
      'Принт не найден',
    );
  }

  readMockup(filename: string): Promise<Buffer> {
    return this.read(
      this.mockupDir,
      filename,
      MOCKUP_FILE_RE,
      'Фотография мокапа не найдена',
    );
  }

  readSheet(filename: string): Promise<Buffer> {
    return this.read(
      this.approvalDir,
      filename,
      SHEET_FILE_RE,
      'Файл согласования не найден',
    );
  }

  /** Удаляет файл принта. Молча: отсутствие файла — не ошибка при замене. */
  async removePrint(filename: string | null | undefined): Promise<void> {
    const safe = path.basename(filename ?? '');
    if (!PRINT_FILE_RE.test(safe)) return;
    const sources = Object.values(SOURCE_EXTENSION).map((ext) =>
      sourceName(safe, ext),
    );
    for (const name of [safe, ...sources]) {
      await fs.unlink(path.join(this.approvalDir, name)).catch(() => undefined);
    }
  }

  /** Удаляет фотографию мокапа. */
  async removeMockup(filename: string | null | undefined): Promise<void> {
    if (!filename || !MOCKUP_FILE_RE.test(path.basename(filename))) return;
    await fs
      .unlink(path.join(this.mockupDir, path.basename(filename)))
      .catch(() => undefined);
  }

  /** Удаляет готовый лист согласования (при удалении версии). */
  async removeSheet(filename: string | null | undefined): Promise<void> {
    if (!filename || !SHEET_FILE_RE.test(path.basename(filename))) return;
    await fs
      .unlink(path.join(this.approvalDir, path.basename(filename)))
      .catch(() => undefined);
  }

  private validate(
    file: UploadedImage,
    allowed: Record<string, true> = ALLOWED_IMAGE,
    formats = 'PNG, JPEG или WEBP',
  ): void {
    if (!allowed[file.mimetype]) {
      throw new BadRequestException(
        `Формат файла не поддерживается — нужен ${formats}`,
      );
    }
    if (file.size > APPROVAL_MAX_BYTES) {
      throw new BadRequestException(
        'Размер файла превышает допустимый — до 30 МБ',
      );
    }
  }

  private async convert(
    file: UploadedImage,
    fullPath: string,
    maxDimension: number,
    quality: number,
    keepAlpha: boolean,
  ): Promise<Omit<SavedImage, 'filename'>> {
    let sourceWidth = 0;
    let sourceHeight = 0;
    let converted: Buffer;
    let width = 0;
    let height = 0;

    try {
      const image = sharp(file.buffer);
      const meta = await image.metadata();
      // rotate() без аргументов доворачивает снимок по EXIF — иначе фото
      // с телефона уезжает набок. Из-за этого же ширина и высота могут
      // поменяться местами, поэтому исходный размер берём уже с учётом
      // ориентации.
      const turned = meta.orientation && meta.orientation >= 5;
      sourceWidth = (turned ? meta.height : meta.width) ?? 0;
      sourceHeight = (turned ? meta.width : meta.height) ?? 0;

      const pipeline = sharp(file.buffer).rotate().resize({
        width: maxDimension,
        height: maxDimension,
        fit: 'inside',
        withoutEnlargement: true,
      });
      const result = await (
        keepAlpha
          ? pipeline.webp({ quality })
          : pipeline.flatten({ background: '#ffffff' }).webp({ quality })
      ).toBuffer({ resolveWithObject: true });
      converted = result.data;
      width = result.info.width;
      height = result.info.height;
    } catch {
      throw new BadRequestException(
        'Не удалось загрузить принт — возможно, файл повреждён',
      );
    }

    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, converted);
    return {
      sourceWidth: sourceWidth || width,
      sourceHeight: sourceHeight || height,
      width,
      height,
    };
  }

  private async read(
    dir: string,
    filename: string,
    pattern: RegExp,
    notFound: string,
  ): Promise<Buffer> {
    // Защита от обхода каталога: работаем только с basename и только с
    // именами, которые сами же и выдали.
    const safe = path.basename(filename);
    if (!pattern.test(safe)) throw new NotFoundException(notFound);
    try {
      return await fs.readFile(path.join(dir, safe));
    } catch {
      throw new NotFoundException(notFound);
    }
  }
}
