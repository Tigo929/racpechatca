import { mkdtemp, readdir, rm, writeFile, mkdir } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import type { ConfigService } from '@nestjs/config';
import sharp from 'sharp';
import type { PrismaService } from 'src/prisma/prisma.service';
import { EyesLayoutStorageService } from './eyes-layout-storage.service';
import { EyesLayoutService } from './eyes-layout.service';

/** Макет «Глаза»: хранение раскладки, исходного фото и выдача шрифта. */

let dir: string;
let storage: EyesLayoutStorageService;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'eyes-'));
  storage = new EyesLayoutStorageService({
    get: () => dir,
  } as unknown as ConfigService);
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const photo = (width = 40, height = 20) =>
  sharp({ create: { width, height, channels: 3, background: '#a87' } });

function build(row: Record<string, unknown> | null) {
  const layout = {
    findUnique: jest.fn().mockResolvedValue(row),
    findMany: jest.fn().mockResolvedValue([]),
    create: jest.fn((args: { data: unknown }) => Promise.resolve(args.data)),
    update: jest.fn((args: { data: object }) =>
      Promise.resolve({ ...row, ...args.data }),
    ),
    delete: jest.fn().mockResolvedValue(row),
  };
  const photos = {
    create: jest.fn((args: { data: { width: number; height: number } }) =>
      Promise.resolve({
        id: 'new',
        width: args.data.width,
        height: args.data.height,
      }),
    ),
    findMany: jest.fn().mockResolvedValue([] as unknown[]),
    findFirst: jest.fn().mockResolvedValue(null),
    deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
  };
  const prisma = {
    eyesLayout: layout,
    eyesLayoutPhoto: photos,
    orderPhoto: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ tshirtItems: [{ id: 'item-1' }] }),
    },
  };
  return {
    layout,
    photos,
    service: new EyesLayoutService(prisma as unknown as PrismaService, storage),
  };
}

describe('фото макета «Глаза»', () => {
  it('хранится байт в байт, без пережатия', async () => {
    const source = await photo().jpeg({ quality: 100 }).toBuffer();
    const saved = await storage.savePhoto(source);
    expect(saved).toMatchObject({ width: 40, height: 20 });
    const read = await storage.readPhoto(saved.filename);
    expect(read.contentType).toBe('image/jpeg');
    expect(read.buffer.equals(source)).toBe(true);
  });

  it('размер отдаётся с учётом поворота по EXIF', async () => {
    const source = await photo()
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    expect(await storage.savePhoto(source)).toMatchObject({
      width: 20,
      height: 40,
    });
  });

  it('не картинка — понятный отказ, файл не остаётся', async () => {
    await expect(storage.savePhoto(Buffer.from('hello'))).rejects.toThrow(
      'нужен JPG, PNG или WEBP',
    );
    expect(await readdir(dir)).toEqual([]);
  });

  it('чужое имя файла не читается', async () => {
    await expect(storage.readPhoto('../../.env')).rejects.toThrow(
      'Фото не найдено',
    );
  });

  it('при замене прежний файл убирается, новый остаётся', async () => {
    const old = await storage.savePhoto(await photo().png().toBuffer());
    const { service } = build({ id: 'l1', photoFile: old.filename });
    const updated = await service.setPhoto(
      'l1',
      await photo(80, 50).png().toBuffer(),
    );
    expect(updated).toMatchObject({ photoWidth: 80, photoHeight: 50 });
    expect(await readdir(path.join(dir, 'eyes'))).toEqual([updated.photoFile]);
  });

  it('негодное фото не портит уже загруженное', async () => {
    const old = await storage.savePhoto(await photo().png().toBuffer());
    const { service, layout } = build({ id: 'l1', photoFile: old.filename });
    await expect(service.setPhoto('l1', Buffer.from('x'))).rejects.toThrow();
    expect(layout.update).not.toHaveBeenCalled();
    expect(await readdir(path.join(dir, 'eyes'))).toEqual([old.filename]);
  });
});

describe('фото в буквах макета «Папа»', () => {
  const names = () => readdir(path.join(dir, 'eyes'));

  it('каждое фото хранится отдельно, прежние не затираются', async () => {
    const { service, photos } = build({ id: 'l1', state: {} });
    const png = await photo(30, 45).png().toBuffer();
    await expect(
      Promise.all([1, 2, 3, 4].map(() => service.addPhoto('l1', png))),
    ).resolves.toHaveLength(4);
    expect(await names()).toHaveLength(4);
    expect(photos.deleteMany).not.toHaveBeenCalled();
  });

  it('лишние заменённые снимки убираются, стоящие в буквах — нет', async () => {
    const { service, photos } = build({
      id: 'l1',
      state: { letters: [{ photoId: 'p0' }] },
    });
    photos.findMany.mockResolvedValue(
      Array.from({ length: 18 }, (_, i) => ({ id: `p${i}`, file: `f${i}` })),
    );
    await service.addPhoto('l1', await photo().png().toBuffer());
    expect(photos.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ['p1', 'p2'] } },
    });
  });

  it('фото чужого макета не отдаётся', async () => {
    const { service, photos } = build({ id: 'l1' });
    await expect(service.readLetterPhoto('l1', 'p9')).rejects.toThrow(
      'Фото не найдено',
    );
    expect(photos.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'p9', layoutId: 'l1' } }),
    );
  });

  it('удалили макет — файлы фото тоже', async () => {
    const files = await Promise.all(
      [1, 2].map(async () => storage.savePhoto(await photo().png().toBuffer())),
    );
    const { service, photos } = build({ id: 'l1', photoFile: null });
    photos.findMany.mockResolvedValue(files.map((f) => ({ file: f.filename })));
    await service.remove('l1');
    expect(await names()).toEqual([]);
  });
});

describe('раскладка макета «Глаза»', () => {
  it('создаётся под позицию своего заказа', async () => {
    const { service } = build(null);
    await expect(
      service.create({ orderId: 'o1', itemId: 'item-1' }),
    ).resolves.toEqual({ orderId: 'o1', itemId: 'item-1', kind: 'eyes' });
    await expect(
      service.create({ orderId: 'o1', kind: 'papa' }),
    ).resolves.toEqual({ orderId: 'o1', itemId: null, kind: 'papa' });
    await expect(
      service.create({ orderId: 'o1', kind: 'custom' }),
    ).resolves.toEqual({ orderId: 'o1', itemId: null, kind: 'custom' });
    await expect(
      service.create({ orderId: 'o1', itemId: 'чужая' }),
    ).rejects.toThrow('Позиция не принадлежит этому заказу');
  });

  it('слишком большое состояние не сохраняется', async () => {
    const { service, layout } = build({ id: 'l1' });
    await expect(
      service.update('l1', { state: { text: 'я'.repeat(30_000) } }),
    ).rejects.toThrow('слишком большой');
    expect(layout.update).not.toHaveBeenCalled();
  });
});

describe('шрифт макета', () => {
  it('отдаётся только из списка начертаний', async () => {
    const fonts = path.join(dir, 'fonts', 'pf-adamant');
    await mkdir(fonts, { recursive: true });
    await writeFile(path.join(fonts, 'Black.ttf'), 'font');
    expect((await storage.readFont('Black')).toString()).toBe('font');
    await expect(storage.readFont('../secret')).rejects.toThrow(
      'Такого начертания нет',
    );
    await expect(storage.readFont('Bold')).rejects.toThrow(
      'не загружен на сервер',
    );
  });
});
