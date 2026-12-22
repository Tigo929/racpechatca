import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  isDiskConfigured,
  listDisk,
  publishOnDisk,
} from 'src/yandex-disk/yandex-disk';
import {
  DEFAULT_CANVAS_ROOT,
  folderLine,
  foldersOfOrder,
  isServiceFile,
  similarFolder,
  type CanvasFolderState,
  type CanvasFolderView,
} from './canvas-folder';

/** Вложенные папки: глубже и шире этого в заказе холста не бывает. */
const MAX_DEPTH = 3;
const MAX_FOLDERS = 30;

@Injectable()
export class CanvasFolderService {
  private readonly logger = new Logger(CanvasFolderService.name);
  private readonly root: string;

  constructor(config: ConfigService) {
    this.root = (
      config.get<string>('YANDEX_DISK_CANVAS_FOLDER')?.trim() ||
      DEFAULT_CANVAS_ROOT
    ).replace(/\/+$/, '');
  }

  /** Есть ли на Диске папка заказа и что в ней лежит. */
  async find(numberOrder: string): Promise<CanvasFolderView> {
    if (!isDiskConfigured()) {
      return this.no('error', 'Яндекс.Диск к CRM не подключён.');
    }
    const where = this.root.split('/').pop() ?? this.root;
    try {
      const items = await listDisk(this.root);
      const found = foldersOfOrder(items, numberOrder);
      if (found.length === 0) {
        const similar = similarFolder(items, numberOrder);
        return this.no(
          'missing',
          similar
            ? `Папки «${numberOrder}» в «${where}» нет. Есть «${similar}» — если это тот же заказ, переименуйте её в «${numberOrder}».`
            : `Папки «${numberOrder}» в «${where}» нет. Создайте её и положите туда макеты.`,
        );
      }
      if (found.length > 1) {
        return this.no(
          'duplicate',
          `В «${where}» несколько папок с этим номером: ${found
            .map((f) => `«${f.name}»`)
            .join(', ')}. Оставьте одну.`,
        );
      }
      const [folder] = found;
      const { files, bytes } = await this.contents(
        `${this.root}/${folder.name}`,
      );
      if (files.length === 0) {
        return {
          ...this.no(
            'empty',
            `Папка «${folder.name}» на Диске пустая. Если файлы в ней есть, Яндекс.Диск их ещё загружает — подождите.`,
          ),
          name: folder.name,
        };
      }
      return {
        state: 'ready',
        name: folder.name,
        files,
        bytes,
        url: folder.public_url ?? null,
        line: folderLine(folder.public_url ?? null),
        problem: null,
      };
    } catch (error) {
      this.logger.warn(
        `Папку заказа ${numberOrder} на Диске не проверил: ${String(error)}`,
      );
      return this.no(
        'error',
        'Яндекс.Диск сейчас не отвечает. Повторите через минуту.',
      );
    }
  }

  /**
   * Открыть папку заказа по ссылке. Номер проверяем здесь ещё раз, а не
   * верим окну: между проверкой и кнопкой папку могли переименовать.
   */
  async link(numberOrder: string): Promise<string> {
    const folder = await this.find(numberOrder);
    if (folder.state !== 'ready' || !folder.name) {
      throw new BadRequestException(folder.problem ?? 'Папка не готова.');
    }
    try {
      return await publishOnDisk(`${this.root}/${folder.name}`);
    } catch (error) {
      this.logger.warn(
        `Ссылку на папку заказа ${numberOrder} не получил: ${String(error)}`,
      );
      throw new BadRequestException(
        'Яндекс.Диск не дал ссылку на папку. Повторите через минуту.',
      );
    }
  }

  private async contents(path: string) {
    const files: string[] = [];
    let bytes = 0;
    let queue = [{ path, prefix: '', depth: 1 }];
    for (let seen = 0; queue.length > 0 && seen < MAX_FOLDERS; seen += 1) {
      const [current, ...rest] = queue;
      queue = rest;
      for (const item of await listDisk(current.path)) {
        if (item.type === 'dir') {
          if (current.depth < MAX_DEPTH) {
            queue.push({
              path: `${current.path}/${item.name}`,
              prefix: `${current.prefix}${item.name}/`,
              depth: current.depth + 1,
            });
          }
        } else if (!isServiceFile(item.name) && item.size !== 0) {
          files.push(current.prefix + item.name);
          bytes += item.size ?? 0;
        }
      }
    }
    files.sort((a, b) => a.localeCompare(b, 'ru', { numeric: true }));
    return { files, bytes };
  }

  private no(state: CanvasFolderState, problem: string): CanvasFolderView {
    return {
      state,
      name: null,
      files: [],
      bytes: 0,
      url: null,
      line: null,
      problem,
    };
  }
}
