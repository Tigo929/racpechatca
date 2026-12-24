import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from 'src/prisma/prisma.service';
import type { OrderPhotoService } from 'src/order-photo/order-photo.service';
import type { TelegramService } from 'src/telegram/telegram.service';
import type { ContractorChatService } from './contractor-chat.service';
import type { CanvasFolderService } from './canvas-folder.service';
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
    updateMany: jest.fn(() => Promise.resolve({ count: 0 })),
    create: jest.fn(() => Promise.resolve({ id: 'new-task' })),
  };
  const prisma = {
    orderPhoto: {
      findUnique: jest.fn(() =>
        Promise.resolve({
          id: 'order-1',
          numberOrder: '20261222-253',
          productCategory,
        }),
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

  const link = jest.fn((number: string) =>
    Promise.resolve(`https://disk.yandex.ru/d/${number}`),
  );
  const chatFor = jest.fn((mode: string) =>
    Promise.resolve({ title: `Беседа ${mode}`, mode }),
  );
  beforeEach(() => link.mockClear());

  function service(prisma: PrismaService) {
    const config = {
      get: (key: string) =>
        key === 'UPLOAD_DIR'
          ? upload
          : key === 'PRINTER_TELEGRAM_USERNAME'
            ? '@daoartshop'
            : undefined,
    } as unknown as ConfigService;
    return new PrinterTaskService(
      prisma,
      {} as TelegramService,
      {} as OrderPhotoService,
      { link } as unknown as CanvasFolderService,
      config,
      { chatFor } as unknown as ContractorChatService,
    );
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
      data: {
        orderId: 'order-1',
        recipient: 'daoartshop',
        text: 'Заказ 1',
        folderUrl: null,
      },
    });
    expect(link).not.toHaveBeenCalled();
  });

  it('ссылка на папку заказа дописывается в текст сама', async () => {
    const { prisma, printerTask } = setup([]);
    await service(prisma).createDraft('order-1', 'Заказ 1', undefined, true);
    expect(link).toHaveBeenCalledWith('20261222-253');
    const url = 'https://disk.yandex.ru/d/20261222-253';
    expect(printerTask.create).toHaveBeenCalledWith({
      data: {
        orderId: 'order-1',
        recipient: 'daoartshop',
        text: `Заказ 1\n\nМакеты для печати (Яндекс Диск): ${url}`,
        folderUrl: url,
      },
    });
  });

  it('папка не совпала с номером заказа — задания нет', async () => {
    const { prisma, printerTask } = setup([]);
    link.mockRejectedValueOnce(new Error('Папки «20261222-253» нет'));
    await expect(
      service(prisma).createDraft('order-1', 'Заказ 1', undefined, true),
    ).rejects.toThrow('нет');
    expect(printerTask.create).not.toHaveBeenCalled();
  });

  it('проверка: сумма остаётся в задании, заказ не трогаем', async () => {
    const { prisma, printerTask } = setup([]);
    await service(prisma).createDraft(
      'order-1',
      'Заказ 1',
      { collect: 1425 },
      false,
      'test',
    );
    // orderPhoto.update в заготовке нет: обращение к нему уронило бы тест.
    expect(printerTask.create).toHaveBeenCalledWith({
      data: {
        orderId: 'order-1',
        recipient: 'Беседа TEST',
        text: 'Заказ 1',
        folderUrl: null,
        channel: 'test',
        collect: 1425,
      },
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

describe('PrinterTaskService: статус заказа', () => {
  function build(
    orderStatus: string,
    delivered = 0,
    from = 'NEW',
    folderUrl: string | null = 'https://disk.yandex.ru/d/x',
    channel = 'direct',
  ) {
    const task = {
      id: 't1',
      orderId: 'o1',
      status: 'draft',
      text: 'Заказ 1',
      files: [],
      folderUrl,
      recipient: 'daoartshop',
      channel,
      collect: 1425,
      createdAt: new Date(),
      sentAt: null,
      order: { numberOrder: '1', status: orderStatus },
    };
    const updateStatusOrder = jest.fn(() => Promise.resolve({}));
    const sendToOwner = jest.fn((text: string) => Promise.resolve(text));
    const send = jest.fn(() => Promise.resolve());
    const chatFor = jest.fn((mode: string) => Promise.resolve({ mode }));
    const prisma = {
      printerTask: {
        findUnique: jest.fn(() => Promise.resolve(task)),
        update: jest.fn(({ data }: { data: object }) =>
          Promise.resolve({ ...task, ...data }),
        ),
        count: jest.fn(() => Promise.resolve(delivered)),
      },
      statusHistory: {
        findFirst: jest.fn(() => Promise.resolve({ fromStatus: from })),
      },
    } as unknown as PrismaService;
    const service = new PrinterTaskService(
      prisma,
      { sendToOwner } as unknown as TelegramService,
      { updateStatusOrder } as unknown as OrderPhotoService,
      {} as CanvasFolderService,
      { get: () => undefined } as unknown as ConfigService,
      { chatFor, send } as unknown as ContractorChatService,
    );
    return { service, updateStatusOrder, sendToOwner, send };
  }
  const me = { id: 'admin', role: 'ADMIN' };

  it('рабочая беседа: заказ уходит ботом, а не в очередь greeter', async () => {
    const { service, updateStatusOrder, send } = build(
      'NEW',
      0,
      'NEW',
      'https://disk.yandex.ru/d/x',
      'chat',
    );
    await expect(service.submit('t1', me)).resolves.toMatchObject({
      status: 'sent',
    });
    expect(send).toHaveBeenCalledWith('o1', 'Заказ 1', { mode: 'LIVE' }, 1425);
    expect(updateStatusOrder).toHaveBeenCalledTimes(1);
  });

  it('проверка: статус заказа прежний, макеты не обязательны', async () => {
    const { service, updateStatusOrder, send } = build(
      'NEW',
      0,
      'NEW',
      null,
      'test',
    );
    await service.submit('t1', me);
    expect(send).toHaveBeenCalledWith('o1', 'Заказ 1', { mode: 'TEST' }, 1425);
    expect(updateStatusOrder).not.toHaveBeenCalled();
  });

  it('бот не достучался — заказ остаётся как был', async () => {
    const { service, updateStatusOrder, send } = build(
      'NEW',
      0,
      'NEW',
      'https://disk.yandex.ru/d/x',
      'chat',
    );
    send.mockRejectedValueOnce(new Error('не ушло'));
    await expect(service.submit('t1', me)).rejects.toThrow('не ушло');
    expect(updateStatusOrder).not.toHaveBeenCalled();
  });

  it.each(['LEAD', 'NEW', 'APPROVAL_SENT'])(
    'отправка переводит заказ %s в «У подрядчика»',
    async (status) => {
      const { service, updateStatusOrder } = build(status);
      await service.submit('t1', me);
      expect(updateStatusOrder).toHaveBeenCalledWith(
        'o1',
        { status: 'SENT' },
        'admin',
        'ADMIN',
        { automatic: true },
      );
    },
  );

  it.each(['SENT', 'READY', 'PAID'])(
    'повторная отправка заказа %s статус не трогает',
    async (status) => {
      const { service, updateStatusOrder } = build(status);
      await service.submit('t1', me);
      expect(updateStatusOrder).not.toHaveBeenCalled();
    },
  );

  it('ни папки, ни файлов — задание не уходит', async () => {
    const { service, updateStatusOrder } = build('NEW', 0, 'NEW', null);
    await expect(service.submit('t1', me)).rejects.toThrow('Нет макетов');
    expect(updateStatusOrder).not.toHaveBeenCalled();
  });

  it('пустой файл не принимаем: текст ушёл бы без картинки', async () => {
    const { service } = build('NEW');
    await expect(
      service.addFile('t1', {
        originalname: 'з.png',
        buffer: Buffer.alloc(0),
        size: 0,
      } as Express.Multer.File),
    ).rejects.toThrow('пустой');
  });

  it('статус не сменился — задание всё равно в очереди', async () => {
    const { service, updateStatusOrder } = build('NEW');
    updateStatusOrder.mockRejectedValueOnce(new Error('занято'));
    await expect(service.submit('t1', me)).resolves.toMatchObject({
      status: 'queued',
    });
  });

  it.each([
    ['APPROVAL_SENT', 'APPROVAL_SENT', 'На согласовании'],
    ['NEW', 'NEW', 'Новый'],
    ['LEAD', 'NEW', 'Новый'],
  ])(
    'задание не дошло — заказ из %s возвращается в %s',
    async (from, back, label) => {
      const { service, updateStatusOrder, sendToOwner } = build(
        'SENT',
        0,
        from,
      );
      await service.mark('t1', 'privacy');
      expect(updateStatusOrder).toHaveBeenCalledWith(
        'o1',
        { status: back },
        'system',
        'ADMIN',
        { automatic: true },
      );
      expect(sendToOwner.mock.calls[0][0]).toContain(
        `Статус вернули в «${label}»`,
      );
    },
  );

  it('не дошло повторное задание — статус остаётся', async () => {
    const { service, updateStatusOrder, sendToOwner } = build('SENT', 1);
    await service.mark('t1', 'error');
    expect(updateStatusOrder).not.toHaveBeenCalled();
    expect(sendToOwner.mock.calls[0][0]).not.toContain('Статус вернули');
  });
});
