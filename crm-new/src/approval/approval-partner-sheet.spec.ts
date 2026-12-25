import { ApprovalService } from './approval.service';

/**
 * Два листа из одного макета: клиенту чистый, исполнителю — со стороной,
 * размером и примечанием у принта.
 *
 * Примечание пишут для производства. Попади оно клиенту — это неловкость,
 * не попади исполнителю — испорченная футболка, поэтому обе стороны
 * проверяем отдельно.
 */

const PRINT = {
  templateKey: 'black_front',
  printFile: 'print-1.webp',
  widthMm: 285,
  heightMm: 131,
  x: 0.5,
  y: 0.4,
};

function build(row: Record<string, unknown> = {}) {
  const approval = {
    id: 'approval',
    orderId: 'order',
    itemId: 'shirt',
    version: 2,
    status: 'DRAFT',
    shirtColor: 'Чёрный',
    shirtSize: 'L',
    comment: null,
    sides: { FRONT: PRINT },
    previewFile: null,
    partnerFile: null,
    updatedAt: new Date('2026-12-25T10:00:00Z'),
    finalizedAt: null,
    telegramDelivery: null,
    order: {
      items: [],
      tshirtItems: [{ id: 'shirt', clientItem: false, printLocation: 'FRONT' }],
    },
    ...row,
  };
  const saved: Record<string, unknown>[] = [];
  const prisma = {
    printApproval: {
      findUnique: jest.fn().mockResolvedValue(approval),
      findFirst: jest.fn().mockResolvedValue({ version: 2 }),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn(({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({ ...approval, ...data }),
      ),
      delete: jest.fn(),
      update: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        saved.push(data);
        return Promise.resolve({ ...approval, ...data });
      }),
    },
    orderPhoto: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'order',
        numberOrder: '20261225-400',
        items: [],
        tshirtItems: [
          { id: 'shirt', color: 'Чёрный', size: 'L', printLocation: 'FRONT' },
        ],
      }),
    },
    mockupTemplate: {
      findMany: jest.fn().mockResolvedValue([
        {
          key: 'black_front',
          title: 'Чёрная, перед',
          imageFile: 'mockup.webp',
          printAreaX: 1,
          printAreaY: 1,
          printAreaWidth: 10,
          printAreaHeight: 10,
          printAreaWidthMm: 300,
          printAreaHeightMm: 400,
        },
      ]),
    },
  };
  const storage = {
    saveSheet: jest.fn((_id: string, _version: number, png: Buffer) =>
      Promise.resolve(`${png.toString()}.png`),
    ),
    readSheet: jest.fn((file: string) => Promise.resolve(Buffer.from(file))),
    removeSheet: jest.fn().mockResolvedValue(undefined),
    removePrint: jest.fn().mockResolvedValue(undefined),
    copyPrint: jest.fn().mockResolvedValue('print-copy.webp'),
  };
  const render = {
    renderSheet: jest.fn((input: { partner?: boolean; note?: string | null }) =>
      Promise.resolve(Buffer.from(input.partner ? 'partner' : 'client')),
    ),
  };
  const service = new ApprovalService(
    prisma as never,
    storage as never,
    render as never,
    {
      findByColorAndSide: jest.fn().mockResolvedValue({ key: 'black_front' }),
    } as never,
  );
  return { service, prisma, storage, render, saved };
}

describe('лист для исполнителя', () => {
  it('с примечанием «Готово» собирает два листа, и клиентский — без него', async () => {
    const { service, saved, render } = build({
      comment: ' Отступ от горловины 7 см ',
    });
    await service.finalize('approval');
    expect(saved[0]).toMatchObject({
      previewFile: 'client.png',
      partnerFile: 'partner.png',
    });
    expect(render.renderSheet.mock.calls.map(([input]) => input.note)).toEqual([
      undefined,
      'Отступ от горловины 7 см',
    ]);
  });

  it.each([null, '', '   '])(
    'без примечания (%p) у исполнителя всё равно свой лист, прежний убирается',
    async (comment) => {
      const { service, saved, storage } = build({
        comment,
        partnerFile: 'old-partner.png',
      });
      await service.finalize('approval');
      expect(saved[0]).toMatchObject({
        previewFile: 'client.png',
        partnerFile: 'partner.png',
      });
      expect(storage.removeSheet).toHaveBeenCalledWith('old-partner.png');
    },
  );

  it('скачивание: каждому своё, и по имени файлы не спутать', async () => {
    const { service } = build({
      comment: 'x',
      previewFile: 'client.png',
      partnerFile: 'partner.png',
    });
    const client = await service.readSheet('approval');
    const partner = await service.readSheet('approval', 'partner');
    expect(client.buffer.toString()).toBe('client.png');
    expect(client.filename).toBe('Согласование_20261225-400_v2.png');
    expect(partner.buffer.toString()).toBe('partner.png');
    expect(partner.filename).toBe('Исполнителю_20261225-400_v2.png');
  });

  it('старый макет без листа исполнителя — отдаём общий', async () => {
    const { service } = build({ previewFile: 'client.png' });
    const partner = await service.readSheet('approval', 'partner');
    expect(partner.buffer.toString()).toBe('client.png');
    expect(partner.filename).toBe('Согласование_20261225-400_v2.png');
  });

  it('предпросмотр по умолчанию клиентский', async () => {
    const { service } = build({ comment: 'Отступ 7 см' });
    expect((await service.preview('approval')).toString()).toBe('client');
    expect((await service.preview('approval', 'partner')).toString()).toBe(
      'partner',
    );
  });

  it('новая версия забирает примечание прошлой', async () => {
    const { service, prisma } = build({ comment: 'Отступ 7 см' });
    await service.create({ orderId: 'order', copyFromId: 'approval' }, 'u1');
    expect(prisma.printApproval.create.mock.calls[0][0].data).toMatchObject({
      comment: 'Отступ 7 см',
      version: 3,
    });
  });

  it('удаление версии убирает оба файла', async () => {
    const { service, storage } = build({
      previewFile: 'client.png',
      partnerFile: 'partner.png',
    });
    await service.remove('approval');
    expect(storage.removeSheet).toHaveBeenCalledWith('client.png');
    expect(storage.removeSheet).toHaveBeenCalledWith('partner.png');
  });
});
