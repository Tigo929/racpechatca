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
  const prisma = {
    eyesLayout: layout,
    orderPhoto: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ tshirtItems: [{ id: 'item-1' }] }),
    },
  };
  return {
    layout,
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

describe('раскладка макета «Глаза»', () => {
  it('создаётся под позицию своего заказа', async () => {
    const { service } = build(null);
    await expect(
      service.create({ orderId: 'o1', itemId: 'item-1' }),
    ).resolves.toEqual({ orderId: 'o1', itemId: 'item-1' });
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
