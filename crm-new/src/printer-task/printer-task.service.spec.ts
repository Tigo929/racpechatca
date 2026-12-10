import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from 'src/prisma/prisma.service';
import type { TelegramService } from 'src/telegram/telegram.service';
import { DRAFT_TTL_MS, PrinterTaskService } from './printer-task.service';

/** Ровно то, чем сервис пользуется в таблице PrinterTask. */
function setup(
  rows: { id: string; status: string; createdAt: Date }[],
  productCategory = 'CANVAS',
) {
  const printerTask = {
    findMany: jest.fn(
      ({ where }: { where: { status: string; createdAt: { lt: Date } } }) =>
        Promise.resolve(
          rows
            .filter(
              (r) =>
                r.status === where.status && r.createdAt < where.createdAt.lt,
            )
            .map((r) => ({ id: r.id })),
        ),
    ),
    deleteMany: jest.fn(() => Promise.resolve({ count: 0 })),
    create: jest.fn(() => Promise.resolve({ id: 'new-task' })),
  };
  const prisma = {
    orderPhoto: {
      findUnique: jest.fn(() =>
        Promise.resolve({ id: 'order-1', productCategory }),
      ),
    },
    printerTask,
  } as unknown as PrismaService;
  return { prisma, printerTask };
}

describe('PrinterTaskService.createDraft', () => {
  let upload: string;

  beforeEach(async () => {
    upload = await fs.mkdtemp(path.join(os.tmpdir(), 'printer-task-'));
  });
  afterEach(async () => {
    await fs.rm(upload, { recursive: true, force: true });
  });

  function service(prisma: PrismaService) {
    const config = {
      get: (key: string) =>
        key === 'UPLOAD_DIR'
          ? upload
          : key === 'PRINTER_TELEGRAM_USERNAME'
            ? '@daoartshop'
            : undefined,
    } as unknown as ConfigService;
    return new PrinterTaskService(prisma, {} as TelegramService, config);
  }

  it('убирает брошенные черновики вместе с файлами, свежие не трогает', async () => {
    const old = new Date(Date.now() - DRAFT_TTL_MS - 60_000);
    const { prisma, printerTask } = setup([
      { id: 'stale', status: 'draft', createdAt: old },
      { id: 'fresh', status: 'draft', createdAt: new Date() },
      { id: 'queued', status: 'queued', createdAt: old },
    ]);
    for (const id of ['stale', 'fresh']) {
      await fs.mkdir(path.join(upload, 'printer-tasks', id), {
        recursive: true,
      });
      await fs.writeFile(
        path.join(upload, 'printer-tasks', id, '001.jpg'),
        'x',
      );
    }

    const result = await service(prisma).createDraft('order-1', ' Заказ 1 ');

    expect(result).toEqual({ id: 'new-task' });
    expect(printerTask.deleteMany).toHaveBeenCalledWith({
      where: { id: { in: ['stale'] }, status: 'draft' },
    });
    await expect(
      fs.access(path.join(upload, 'printer-tasks', 'stale')),
    ).rejects.toThrow();
    await expect(
      fs.access(path.join(upload, 'printer-tasks', 'fresh', '001.jpg')),
    ).resolves.toBeUndefined();
    expect(printerTask.create).toHaveBeenCalledWith({
      data: { orderId: 'order-1', recipient: 'daoartshop', text: 'Заказ 1' },
    });
  });

  it('сбой уборки не мешает отправить новое задание', async () => {
    const { prisma, printerTask } = setup([]);
    printerTask.findMany.mockRejectedValueOnce(new Error('db down'));

    await expect(
      service(prisma).createDraft('order-1', 'Заказ 1'),
    ).resolves.toEqual({ id: 'new-task' });
    expect(printerTask.deleteMany).not.toHaveBeenCalled();
  });

  it.each(['PHOTO', 'TSHIRT'])(
    'заказ %s подрядчику по холстам не уходит',
    async (category) => {
      const { prisma, printerTask } = setup([], category);

      await expect(
        service(prisma).createDraft('order-1', 'Заказ 1'),
      ).rejects.toThrow('только по заказам холстов');
      expect(printerTask.create).not.toHaveBeenCalled();
    },
  );
});
