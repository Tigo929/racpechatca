import { ApprovalService } from './approval.service';
import { sheetPrintLocations } from './approval-sides';

/**
 * Спина ↔ перед прямо в листе согласования.
 *
 * «Глаза» заводятся со спиной, но бывает, что клиент просит перед. Сторона
 * живёт в заказе: её читают и лист, и исполнитель, — поэтому переключение
 * обязано менять заказ и лист вместе и не терять загруженный принт.
 */

const PRINT = {
  templateKey: 'tshirt_black_back',
  printFile: 'print-1.webp',
  widthMm: 280,
  heightMm: 240,
  x: 0.5,
  y: 0.34,
};

function build(options: {
  location: string;
  sides?: unknown;
  itemId?: string | null;
  template?: boolean;
}) {
  const row = {
    id: 'approval',
    orderId: 'order',
    itemId: options.itemId === undefined ? 'eyes' : options.itemId,
    version: 1,
    shirtColor: 'Чёрный',
    shirtSize: 'XL',
    sides: options.sides ?? {},
    updatedAt: new Date('2026-12-21T19:10:00Z'),
    finalizedAt: null,
    order: {
      items: [],
      tshirtItems: [
        { id: 'papa', clientItem: false, printLocation: 'FRONT' },
        { id: 'eyes', clientItem: false, printLocation: options.location },
      ],
    },
  };
  const itemUpdate = jest.fn();
  const approvalUpdate = jest.fn();
  const prisma = {
    printApproval: {
      findUnique: jest.fn().mockResolvedValue(row),
      update: approvalUpdate,
    },
    itemTshirt: { update: itemUpdate },
    $transaction: jest.fn().mockResolvedValue([]),
  };
  const service = new ApprovalService(
    prisma as never,
    {} as never,
    {} as never,
    {
      findByColorAndSide: jest
        .fn()
        .mockImplementation((_color: string, side: string) =>
          Promise.resolve(
            options.template === false
              ? null
              : { key: `tshirt_black_${side.toLowerCase()}` },
          ),
        ),
    } as never,
  );
  return { service, itemUpdate, approvalUpdate };
}

describe('смена стороны печати в листе', () => {
  it('со спины на перед: меняет заказ и переносит принт вместе с раскладкой', async () => {
    const { service, itemUpdate, approvalUpdate } = build({
      location: 'BACK',
      sides: { BACK: PRINT },
    });

    await service.switchSide('approval', 'FRONT');

    expect(itemUpdate).toHaveBeenCalledWith({
      where: { id: 'eyes' },
      data: { printLocation: 'FRONT' },
    });
    const [[{ data }]] = approvalUpdate.mock.calls as [
      [{ data: { sides: Record<string, unknown> } }],
    ];
    expect(data.sides.BACK).toBeUndefined();
    expect(data.sides.FRONT).toMatchObject({
      templateKey: 'tshirt_black_front',
      printFile: 'print-1.webp',
      widthMm: 280,
      y: 0.34,
    });
  });

  it('пустой лист переключается без принта', async () => {
    const { service, itemUpdate } = build({ location: 'BACK' });
    await service.switchSide('approval', 'FRONT');
    expect(itemUpdate).toHaveBeenCalledTimes(1);
  });

  it('нет мокапа для другой стороны — заказ не трогаем', async () => {
    const { service, itemUpdate } = build({
      location: 'BACK',
      sides: { BACK: PRINT },
      template: false,
    });
    await expect(service.switchSide('approval', 'FRONT')).rejects.toThrow(
      'Нет шаблона мокапа',
    );
    expect(itemUpdate).not.toHaveBeenCalled();
  });

  it.each(['FRONT_BACK', 'BY_TZ', 'SLEEVE_LEFT'])(
    'печать %s так не меняется',
    async (location) => {
      const { service, itemUpdate } = build({ location });
      await expect(service.switchSide('approval', 'FRONT')).rejects.toThrow(
        'Место печати',
      );
      expect(itemUpdate).not.toHaveBeenCalled();
      await expect(service.get('approval')).resolves.toMatchObject({
        canSwitchSide: false,
      });
    },
  );
});

describe('лист берёт сторону у своей позиции', () => {
  it('«Глаза» рядом с «Папой» требуют только спину', async () => {
    const { service } = build({ location: 'BACK' });
    await expect(service.get('approval')).resolves.toMatchObject({
      requiredSides: ['BACK'],
      strictSides: true,
      canSwitchSide: true,
    });
  });

  it('лист без привязки по-прежнему смотрит на весь заказ', () => {
    const positions = [
      { id: 'a', printLocation: 'FRONT' },
      { id: 'b', printLocation: 'BACK' },
    ];
    expect(sheetPrintLocations(null, positions)).toEqual(['FRONT', 'BACK']);
    expect(sheetPrintLocations('b', positions)).toEqual(['BACK']);
    expect(sheetPrintLocations('нет такой', positions)).toEqual([
      'FRONT',
      'BACK',
    ]);
  });
});
