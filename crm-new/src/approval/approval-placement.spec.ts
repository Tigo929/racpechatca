import {
  fullWidthPlacement,
  isOutsidePrintArea,
  printRect,
} from './approval-geometry';
import type { ApprovalSideState } from './approval-state';
import { ApprovalService } from './approval.service';

/**
 * Принт сам встаёт на всю ширину зоны печати, к её верху (23.12.2026).
 * До этого он ложился на 80 % по центру, и каждый заказ растягивали руками.
 */

const TEMPLATE = {
  key: 'tshirt_black_front',
  imageFile: 'mockup.webp',
  printAreaX: 632,
  printAreaY: 1003,
  printAreaWidth: 932,
  printAreaHeight: 1165,
  printAreaWidthMm: 400,
  printAreaHeightMm: 500,
};

describe('принт на всю ширину зоны', () => {
  it.each([
    ['ПАПА', 6732, 2453],
    ['Глаза', 3396, 2925],
    ['кастом 28 × 32', 3307, 3780],
  ])('%s: от края до края, сверху, без искажения', (_name, w, h) => {
    const place = fullWidthPlacement(w, h, TEMPLATE);
    const state = { ...place, rotation: 0 } as ApprovalSideState;
    const rect = printRect(state, TEMPLATE);
    expect(rect.left).toBeCloseTo(TEMPLATE.printAreaX);
    expect(rect.width).toBeCloseTo(TEMPLATE.printAreaWidth);
    expect(rect.top).toBeCloseTo(TEMPLATE.printAreaY);
    expect(rect.height / rect.width).toBeCloseTo(h / w);
    expect(isOutsidePrintArea(state, TEMPLATE)).toBe(false);
  });

  it('высокий принт вписан по высоте и не вылезает из зоны', () => {
    const place = fullWidthPlacement(1000, 2000, TEMPLATE);
    expect(place.viewHeight).toBeCloseTo(1);
    expect(place.viewWidth).toBeLessThan(1);
    expect(place.x).toBe(0.5);
  });
});

function build(previous?: object) {
  const update = jest.fn((args: { data: { sides: unknown } }) =>
    Promise.resolve(args),
  );
  const row = {
    id: 'a',
    shirtColor: 'Чёрный',
    sides: previous ? { FRONT: previous } : {},
    order: { items: [], tshirtItems: [] },
  };
  const service = new ApprovalService(
    {
      printApproval: { findUnique: () => Promise.resolve(row), update },
    } as never,
    {
      savePrint: () =>
        Promise.resolve({
          filename: 'new.webp',
          sourceWidth: 3396,
          sourceHeight: 2925,
        }),
      removePrint: () => Promise.resolve(),
    } as never,
    {} as never,
    { findByColorAndSide: () => Promise.resolve(TEMPLATE) } as never,
  );
  return async () => {
    await service
      .uploadPrint('a', 'FRONT', { originalname: 'p.png' } as never, {
        widthMm: 288,
        heightMm: 248,
      })
      .catch(() => undefined);
    return (update.mock.calls[0][0].data.sides as { FRONT: ApprovalSideState })
      .FRONT;
  };
}

describe('загрузка принта', () => {
  const moved = {
    templateKey: 'tshirt_black_front',
    printFile: 'old.webp',
    printWidthPx: 3396,
    printHeightPx: 2925,
    widthMm: 288,
    heightMm: 248,
    viewWidth: 0.5,
    viewHeight: 0.34,
    x: 0.4,
    y: 0.6,
    rotation: 5,
  };

  it('новый — на всю ширину, сантиметры из файла не меняются', async () => {
    const side = await build()();
    expect(side.viewWidth).toBe(1);
    expect(side.y - side.viewHeight / 2).toBeCloseTo(0);
    expect(side).toMatchObject({ widthMm: 288, heightMm: 248, rotation: 0 });
  });

  it('исправленный файл тех же пропорций остаётся на своём месте', async () => {
    expect(await build(moved)()).toMatchObject({
      viewWidth: 0.5,
      viewHeight: 0.34,
      x: 0.4,
      y: 0.6,
      rotation: 5,
    });
  });

  it('файл других пропорций встаёт заново, а не сплющивается', async () => {
    const side = await build({ ...moved, printHeightPx: 6000 })();
    expect(side.viewWidth).toBe(1);
    expect(side.viewHeight).toBeCloseTo((2925 / 3396) * (932 / 1165));
  });
});
