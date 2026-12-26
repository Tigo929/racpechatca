import { NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import sharp from 'sharp';
import type { PrismaService } from 'src/prisma/prisma.service';
import { DeliveryQrController } from './delivery-qr.controller';
import { DeliveryQrStorageService } from './delivery-qr-storage.service';

/**
 * QR доставки Ozon: код сканируют, поэтому файл хранится нетронутым,
 * а замена не должна ни терять прошлый QR при сбое, ни копить старые.
 */
const PDF = Buffer.from('%PDF-1.4 этикетка');
const picture = (format: 'png' | 'jpeg' | 'webp' | 'tiff') =>
  sharp({
    create: { width: 40, height: 40, channels: 3, background: '#fff' },
  })
    .toFormat(format)
    .toBuffer();

let dir: string;
let order: { id: string; deliveryQrFile: string | null } | null;
let findFirst: jest.Mock;
let update: jest.Mock;
let controller: DeliveryQrController;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'delivery-qr-'));
  order = { id: 'o1', deliveryQrFile: null };
  findFirst = jest.fn(() => Promise.resolve(order && { ...order }));
  update = jest.fn(({ data }: { data: { deliveryQrFile: string | null } }) => {
    order!.deliveryQrFile = data.deliveryQrFile;
    return Promise.resolve(order);
  });
  controller = new DeliveryQrController(
    { orderPhoto: { findFirst, update } } as unknown as PrismaService,
    new DeliveryQrStorageService({
      get: () => dir,
    } as unknown as ConfigService),
  );
});
afterEach(() => fs.rm(dir, { recursive: true, force: true }));

const upload = (buffer: Buffer) =>
  controller.upload('o1', { buffer } as Express.Multer.File);
const stored = () =>
  fs.readdir(path.join(dir, 'delivery-qr')).catch(() => [] as string[]);

it.each([
  ['png', 'png'],
  ['jpeg', 'jpg'],
  ['webp', 'webp'],
] as const)('картинка %s хранится байт в байт', async (format, extension) => {
  const buffer = await picture(format);
  const { deliveryQrFile } = await upload(buffer);

  expect(deliveryQrFile).toMatch(new RegExp(`\\.${extension}$`));
  const saved = await fs.readFile(
    path.join(dir, 'delivery-qr', deliveryQrFile!),
  );
  expect(saved.equals(buffer)).toBe(true);
});

it('принимает PDF, а остальное — нет', async () => {
  expect((await upload(PDF)).deliveryQrFile).toMatch(/\.pdf$/);

  for (const bad of [await picture('tiff'), Buffer.from('текст')]) {
    await expect(upload(bad)).rejects.toThrow('PNG, JPG, WEBP или PDF');
  }
  // Неудачная попытка прошлый QR не трогает.
  expect(await stored()).toEqual([order!.deliveryQrFile]);
});

it('замена и удаление стирают прошлый файл и пишут в заказ', async () => {
  await upload(PDF);
  await upload(await picture('png'));
  expect(await stored()).toEqual([order!.deliveryQrFile]);

  await expect(controller.remove('o1')).resolves.toEqual({
    deliveryQrFile: null,
  });
  expect(await stored()).toEqual([]);
  // Каждая запись в заказ двигает updatedAt — по нему портал видит правку.
  expect(update).toHaveBeenCalledTimes(3);
});

it('сбой записи оставляет прошлый QR', async () => {
  await upload(PDF);
  const before = await stored();
  update.mockRejectedValueOnce(new Error('база недоступна'));

  await expect(upload(PDF)).rejects.toThrow('база недоступна');
  expect(await stored()).toEqual(before);
});

it('поле есть только у заявок исполнителю, статус не важен', async () => {
  await upload(PDF);
  expect(findFirst).toHaveBeenCalledWith(
    expect.objectContaining({
      where: { id: 'o1', productCategory: 'TSHIRT', isMarketplacePrint: false },
    }),
  );

  order = null;
  await expect(upload(PDF)).rejects.toThrow(NotFoundException);
});
