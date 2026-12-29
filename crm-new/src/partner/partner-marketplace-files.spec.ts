import { NotFoundException } from '@nestjs/common';
import sharp from 'sharp';
import type { ApprovalStorageService } from 'src/approval/approval-storage.service';
import type { PrismaService } from 'src/prisma/prisma.service';
import { PartnerMarketplaceFilesService } from './partner-marketplace-files.service';

/**
 * Принты заказов с маркетплейса для портала исполнителя.
 *
 * Держим две границы: несогласованный макет наружу не уходит, а заменённый
 * принт получает новый id, чтобы портал не напечатал прежний.
 */
const print = (printFile: string) => ({
  templateKey: 'tshirt_black_back',
  printFile,
  printOriginalName: 'макет.png',
  widthMm: 285,
  heightMm: 245.5,
});

const approval = (over: Record<string, unknown> = {}) => ({
  id: 'appr-2',
  itemId: 'item-1',
  version: 2,
  updatedAt: new Date('2026-12-28T10:32:00Z'),
  shirtColor: 'Чёрный',
  shirtSize: 'XL',
  comment: null,
  sides: { BACK: print('print-aaa.webp') },
  ...over,
});

const order = (over: Record<string, unknown> = {}) => ({
  id: 'order-1',
  numberOrder: '20261228-391',
  partnerTgMessageId: 77,
  tshirtItems: [{ id: 'item-1', color: 'Чёрный', size: 'XL' }],
  approvals: [approval()],
  ...over,
});

function build(found: ReturnType<typeof order> | null, source: Buffer) {
  const findFirst = jest.fn().mockResolvedValue(found);
  const service = new PartnerMarketplaceFilesService(
    { orderPhoto: { findFirst } } as unknown as PrismaService,
    {
      readPrintSource: () =>
        Promise.resolve({ buffer: source, original: true }),
    } as unknown as ApprovalStorageService,
  );
  return { service, findFirst };
}

describe('принты заказа с маркетплейса', () => {
  let source: Buffer;
  beforeAll(async () => {
    source = await sharp({
      create: {
        width: 60,
        height: 52,
        channels: 4,
        background: { r: 255, g: 255, b: 255, alpha: 0 },
      },
    })
      .png()
      .toBuffer();
  });

  it('отдаёт поля, о которых договорились с порталом', async () => {
    const { service } = build(order(), source);

    const { files } = await service.files('order-1');

    expect(files).toEqual([
      expect.objectContaining({
        id: 'print-aaa-back',
        type: 'print',
        content_type: 'image/png',
        side: 'BACK',
        width_cm: 28.5,
        height_cm: 24.55,
        original: true,
        transparent_background: true,
        url: '/partner/orders/order-1/files/print-aaa-back',
      }),
    ]);
  });

  it('PNG уходит байт в байт', async () => {
    const { service } = build(order(), source);

    const file = await service.file('order-1', 'print-aaa-back');

    expect(file.buffer.equals(source)).toBe(true);
    expect(file.contentType).toBe('image/png');
  });

  it('берёт последнюю версию макета', async () => {
    const old = approval({
      id: 'appr-1',
      version: 1,
      sides: { BACK: print('print-old.webp') },
    });
    const { service } = build(order({ approvals: [approval(), old] }), source);

    const { files } = await service.files('order-1');

    expect(files.map(({ id }) => id)).toEqual(['print-aaa-back']);
    await expect(service.file('order-1', 'print-old-back')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('замена принта в том же макете меняет id', async () => {
    const replaced = approval({ sides: { BACK: print('print-bbb.webp') } });
    const { service } = build(order({ approvals: [replaced] }), source);

    const { files } = await service.files('order-1');

    expect(files.map(({ id }) => id)).toEqual(['print-bbb-back']);
    await expect(service.file('order-1', 'print-aaa-back')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('до отправки исполнителю принтов нет', async () => {
    const { service } = build(order({ partnerTgMessageId: null }), source);

    await expect(service.files('order-1')).resolves.toMatchObject({
      files: [],
    });
    await expect(service.file('order-1', 'print-aaa-back')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('ищет только футболки с маркетплейса', async () => {
    const { service, findFirst } = build(null, source);

    await expect(service.files('order-1')).rejects.toThrow(NotFoundException);
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'order-1',
          productCategory: 'TSHIRT',
          isMarketplacePrint: true,
        },
      }),
    );
  });
});
