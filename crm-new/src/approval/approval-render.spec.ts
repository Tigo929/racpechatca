import * as os from 'node:os';
import * as path from 'node:path';
import * as fs from 'node:fs/promises';
import sharp from 'sharp';
import { ApprovalStorageService } from './approval-storage.service';
import {
  ApprovalRenderService,
  type RenderSideInput,
} from './approval-render.service';
import type { ApprovalSideState } from './approval-state';

/**
 * Рендер листа целиком, на настоящих файлах и настоящем sharp.
 *
 * Проверяем именно пиксели: арифметика наложения ошибается тихо — принт
 * встаёт на пару сотен точек мимо, и заметить это можно только глазами на
 * готовом макете. Отдельно проверяем принт, свисающий за край фотографии:
 * sharp отказывается класть накладку больше основы, поэтому невидимую часть
 * мы обрезаем сами, и эта ветка обязана работать.
 */

const MOCKUP_W = 800;
const MOCKUP_H = 1000;

/** Зона печати 400 × 500 px = 200 × 250 мм, то есть ровно 2 точки на миллиметр. */
const CALIBRATION = {
  printAreaX: 200,
  printAreaY: 200,
  printAreaWidth: 400,
  printAreaHeight: 500,
  printAreaWidthMm: 200,
  printAreaHeightMm: 250,
};

describe('отрисовка согласования', () => {
  let dir: string;
  let storage: ApprovalStorageService;
  let render: ApprovalRenderService;
  let mockupFile: string;
  let printFile: string;
  let greyFile: string;

  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'approval-render-'));
    storage = new ApprovalStorageService(
      { get: () => dir } as never,
      // Растеризатор PDF здесь не нужен: в тесте грузятся готовые картинки.
      { rasterizeFirstPage: async () => undefined } as never,
    );
    render = new ApprovalRenderService(storage);

    // Серая «футболка» и красный «принт» — контрастная пара, по которой
    // видно, куда именно лёг принт.
    const mockup = await sharp({
      create: {
        width: MOCKUP_W,
        height: MOCKUP_H,
        channels: 3,
        background: '#808080',
      },
    })
      .png()
      .toBuffer();
    const print = await sharp({
      create: {
        width: 600,
        height: 750,
        channels: 4,
        background: { r: 255, g: 0, b: 0, alpha: 1 },
      },
    })
      .png()
      .toBuffer();

    mockupFile = (
      await storage.saveMockup({
        buffer: mockup,
        mimetype: 'image/png',
        size: mockup.length,
      })
    ).filename;
    printFile = (
      await storage.savePrint({
        buffer: print,
        mimetype: 'image/png',
        size: print.length,
      })
    ).filename;
    const grey = await sharp({
      create: { width: 600, height: 300, channels: 3, background: '#555555' },
    })
      .png()
      .toBuffer();
    greyFile = (
      await storage.savePrint({
        buffer: grey,
        mimetype: 'image/png',
        size: grey.length,
      })
    ).filename;
  });

  afterAll(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  function side(overrides: Partial<ApprovalSideState> = {}): RenderSideInput {
    const state: ApprovalSideState = {
      templateKey: 'tshirt_black_front',
      printFile,
      printOriginalName: 'print.png',
      printWidthPx: 600,
      printHeightPx: 750,
      widthMm: 100,
      heightMm: 125,
      lockRatio: true,
      x: 0.5,
      y: 0.5,
      rotation: 0,
      ...overrides,
    };
    return {
      side: 'FRONT',
      state,
      template: {
        ...CALIBRATION,
        imageFile: mockupFile,
        imageWidth: MOCKUP_W,
        imageHeight: MOCKUP_H,
      },
    };
  }

  async function pixelAt(buffer: Buffer, x: number, y: number) {
    const { data } = await sharp(buffer)
      .extract({ left: x, top: y, width: 1, height: 1 })
      .raw()
      .toBuffer({ resolveWithObject: true });
    return { r: data[0], g: data[1], b: data[2] };
  }

  it('кладёт принт ровно в рассчитанное место', async () => {
    const composed = await render.composeMockup(side());

    // Центр зоны печати: 200 + 200 = 400 по X, 200 + 250 = 450 по Y.
    const inside = await pixelAt(composed, 400, 450);
    expect(inside.r).toBeGreaterThan(200);
    expect(inside.g).toBeLessThan(60);

    // Принт 100 × 125 мм при двух точках на миллиметр — это 200 × 250 px,
    // то есть от 300 до 500 по X. Точка в 280 обязана остаться футболкой.
    const outside = await pixelAt(composed, 280, 450);
    expect(outside.r).toBeGreaterThan(100);
    expect(outside.r).toBeLessThan(160);
    expect(Math.abs(outside.r - outside.g)).toBeLessThan(12);
  });

  it('размер мокапа не меняется от наложения', async () => {
    const composed = await render.composeMockup(side());
    const meta = await sharp(composed).metadata();
    expect(meta.width).toBe(MOCKUP_W);
    expect(meta.height).toBe(MOCKUP_H);
  });

  it('принт, свисающий за край фотографии, обрезается, а не роняет рендер', async () => {
    // Огромный принт, уведённый в угол: за кадром остаётся большая его часть.
    const composed = await render.composeMockup(
      side({ widthMm: 400, heightMm: 500, x: 0, y: 0 }),
    );
    const meta = await sharp(composed).metadata();
    expect(meta.width).toBe(MOCKUP_W);

    const corner = await pixelAt(composed, 5, 5);
    expect(corner.r).toBeGreaterThan(200);
  });

  it('повёрнутый принт остаётся в кадре', async () => {
    const composed = await render.composeMockup(side({ rotation: 45 }));
    const meta = await sharp(composed).metadata();
    expect(meta.width).toBe(MOCKUP_W);

    // Центр не смещается поворотом.
    const center = await pixelAt(composed, 400, 450);
    expect(center.r).toBeGreaterThan(200);
    // Угол неповёрнутого прямоугольника после поворота на 45° освобождается.
    const wasCorner = await pixelAt(composed, 305, 330);
    expect(wasCorner.r).toBeLessThan(200);
  });

  it('принт целиком за кадром просто не рисуется', async () => {
    const composed = await render.composeMockup(side({ x: -1, y: -1 }));
    const meta = await sharp(composed).metadata();
    expect(meta.width).toBe(MOCKUP_W);
  });

  it('двусторонняя печать: страница на каждую сторону плюс страница с обоими принтами', async () => {
    const sheet = await render.renderSheet({
      numberOrder: '20260824-1',
      version: 1,
      shirtColor: 'Чёрный',
      shirtSizeLabel: 'XL',
      date: new Date('2026-08-24T10:00:00Z'),
      sides: [side(), { ...side(), side: 'BACK' }],
    });

    const meta = await sharp(sheet).metadata();
    // Лист альбомный: широкий принт иначе занимал бы узкую полосу посередине.
    expect(meta.width).toBe(2339);
    // Три страницы: лицевая, спина, оба принта вместе.
    expect(meta.height).toBe(1654 * 3);

    // Мокап стоит слева на своей странице — и на первой, и на второй.
    const front = await pixelAt(sheet, 540, 860);
    const back = await pixelAt(sheet, 540, 1654 + 860);
    expect(front.r).toBeGreaterThan(180);
    expect(back.r).toBeGreaterThan(180);

    // На третьей странице два принта рядом: слева перед, справа спина.
    const printLeft = await pixelAt(sheet, 620, 1654 * 2 + 790);
    const printRight = await pixelAt(sheet, 1760, 1654 * 2 + 790);
    expect(printLeft.r).toBeGreaterThan(180);
    expect(printLeft.g).toBeLessThan(120);
    expect(printRight.r).toBeGreaterThan(180);
    expect(printRight.g).toBeLessThan(120);
  });

  it('односторонняя печать: страница изделия и страница принта', async () => {
    const sheet = await render.renderSheet({
      numberOrder: '20260824-2',
      version: 1,
      shirtColor: 'Чёрный',
      shirtSizeLabel: 'XL',
      date: new Date('2026-08-24T10:00:00Z'),
      sides: [side()],
    });

    const meta = await sharp(sheet).metadata();
    expect(meta.width).toBe(2339);
    expect(meta.height).toBe(1654 * 2);

    // Середина второй страницы — сам принт, он красный и во всю ширину.
    const center = await pixelAt(sheet, 1169, 1654 + 790);
    expect(center.r).toBeGreaterThan(180);
    expect(center.g).toBeLessThan(120);

    // Вокруг принта — подложка, подобранная под него: красный на обычном
    // серо-синем рябит, ему достаётся светлая.
    expect(await pixelAt(sheet, 150, 1654 + 800)).toEqual({
      r: 0xf8,
      g: 0xfa,
      b: 0xfc,
    });
  });

  it('без принта второй страницы нет: печатать нечего', async () => {
    const empty = side();
    empty.state.printFile = null;
    const sheet = await render.renderSheet({
      numberOrder: '20260824-3',
      version: 1,
      shirtColor: 'Чёрный',
      shirtSizeLabel: 'XL',
      date: new Date('2026-08-24T10:00:00Z'),
      sides: [empty],
    });

    const meta = await sharp(sheet).metadata();
    // Одна страница: сторона есть, принта нет — печатать нечего.
    expect(meta.height).toBe(1654);
  });

  it('размер печати со страницы принта виден в файле', async () => {
    // Два листа, различающиеся только размером печати. Разные байты
    // означают, что число действительно нарисовано, а не потерялось.
    const base = {
      numberOrder: '20260824-4',
      version: 1,
      shirtColor: 'Чёрный',
      shirtSizeLabel: 'XL',
      date: new Date('2026-08-24T10:00:00Z'),
    };
    const small = await render.renderSheet({
      ...base,
      sides: [side({ widthMm: 103.8, heightMm: 285 })],
    });
    const large = await render.renderSheet({
      ...base,
      sides: [side({ widthMm: 200, heightMm: 285 })],
    });
    expect(small.equals(large)).toBe(false);
  });

  it('печать на спине помечена красным справа, у груди метки нет', async () => {
    const base = {
      numberOrder: '20261225-1',
      version: 1,
      shirtColor: 'Чёрный',
      shirtSizeLabel: 'XL',
      date: new Date('2026-12-25T10:00:00Z'),
    };
    // Принт на силуэте футболки внутри метки.
    const mark = [1299, 1330] as const;
    const back = await render.renderSheet({
      ...base,
      sides: [{ ...side(), side: 'BACK' }],
    });
    expect(await pixelAt(back, ...mark)).toEqual({ r: 220, g: 38, b: 38 });
    // Полоска над меткой чистая: текст в неё не упирается.
    const above = await sharp(back)
      .extract({ left: 1140, top: 1156, width: 1100, height: 6 })
      .toBuffer();
    expect((await sharp(above).stats()).channels[0].min).toBe(255);

    const front = await render.renderSheet({ ...base, sides: [side()] });
    expect(await pixelAt(front, ...mark)).toEqual({ r: 255, g: 255, b: 255 });
  });

  it('у исполнителя спина красной плашкой на фоне принта, у клиента её нет', async () => {
    const base = {
      numberOrder: '20261226-1',
      version: 1,
      shirtColor: 'Чёрный',
      shirtSizeLabel: 'XL',
      date: new Date('2026-12-26T10:00:00Z'),
    };
    const grey = side({ printFile: greyFile });
    const sides = [{ ...grey, side: 'BACK' as const }];
    const partner = await render.renderSheet({ ...base, partner: true, sides });
    const client = await render.renderSheet({ ...base, sides });
    const front = await render.renderSheet({
      ...base,
      partner: true,
      sides: [grey],
    });
    // Верхняя рамка плашки: поле начинается на 256, плашка — на 36 ниже.
    const edge = [1169, 1654 + 295] as const;
    const isRed = async (sheet: Buffer) => {
      const { r, g } = await pixelAt(sheet, ...edge);
      return r > 200 && g < 60;
    };
    expect(await isRed(partner)).toBe(true);
    expect(await isRed(client)).toBe(false);
    expect(await isRed(front)).toBe(false);
  });

  it('примечание — красным над принтом у исполнителя, у клиента его нет', async () => {
    const base = {
      numberOrder: '20261225-2',
      version: 1,
      shirtColor: 'Чёрный',
      shirtSizeLabel: 'XL',
      date: new Date('2026-12-25T10:00:00Z'),
      // Серый принт: красное на странице — только примечание.
      sides: [side({ printFile: greyFile })],
    };
    const client = await render.renderSheet(base);
    const partner = await render.renderSheet({
      ...base,
      partner: true,
      note: 'Отступ от горловины 7 см',
    });

    const redRows = async (sheet: Buffer, top: number, height: number) => {
      const { data, info } = await sharp(sheet)
        .extract({ left: 0, top, width: 2339, height })
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const rows = new Set<number>();
      for (let i = 0; i < data.length; i += 3) {
        if (data[i] === 220 && data[i + 1] === 38 && data[i + 2] === 38)
          rows.add(Math.floor(i / 3 / info.width));
      }
      return [...rows];
    };

    expect(await redRows(client, 0, 1654 * 2)).toHaveLength(0);
    // Лист исполнителя подписан на каждой странице, чтобы его не переслали
    // клиенту; ниже шапки первая страница у обоих одна и та же.
    expect((await redRows(partner, 0, 228)).length).toBeGreaterThan(50);
    expect(await redRows(partner, 228, 1654 - 228)).toHaveLength(0);
    expect((await redRows(partner, 1654, 228)).length).toBeGreaterThan(50);
    const rows = await redRows(partner, 1654 + 228, 1654 - 228);
    expect(rows.length).toBeGreaterThan(80);
    // Принт широкий, поэтому всё красное — над ним.
    expect(Math.max(...rows)).toBeLessThan(500);
  });

  it('длинное примечание помещается целиком: принт уступает место, но не пропадает', async () => {
    const sheet = await render.renderSheet({
      numberOrder: '20261225-3',
      version: 1,
      shirtColor: 'Чёрный',
      shirtSizeLabel: 'XL',
      clientItem: true,
      partner: true,
      note: `${'ШИРИНА ЩИТА & <край> '.repeat(40)}\n${'строка\n'.repeat(25)}`,
      date: new Date('2026-12-25T10:00:00Z'),
      sides: [side()],
    });
    const meta = await sharp(sheet).metadata();
    expect(meta.height).toBe(1654 * 2);
    // Принт красный (255, 0, 0) и стоит ниже рамки.
    const center = await pixelAt(sheet, 1169, 1654 + 1200);
    expect(center.r).toBeGreaterThan(240);
    expect(center.g).toBeLessThan(20);
    // Между рамкой примечания и принтом — чистый фон.
    const under = 256 + 108 + 36 + 132 + 24 + 422 + 12;
    expect(await pixelAt(sheet, 1169, 1654 + under)).toEqual({
      r: 0xf8,
      g: 0xfa,
      b: 0xfc,
    });
  });

  it('стикер попадает на лист: заказ с площадки печатник находит по хвосту номера', async () => {
    // Сравниваем два листа, одинаковых во всём, кроме стикера. Разные
    // байты означают, что значение действительно нарисовано, а не молча
    // потерялось где-то по дороге от заказа до разметки.
    const base = {
      numberOrder: '48912345-0031',
      version: 1,
      shirtColor: 'Чёрный',
      shirtSizeLabel: 'XL',
      date: new Date('2026-09-28T10:00:00Z'),
      sides: [side()],
    };
    const without = await render.renderSheet({ ...base, partner: true });
    const withSticker = await render.renderSheet({
      ...base,
      partner: true,
      sticker: '0311',
    });
    expect(Buffer.compare(without, withSticker)).not.toBe(0);
  });

  it('лист для площадки печатает артикул вместо размера принта', async () => {
    // Печатнику нужен артикул: по нему он сверяется с карточкой Ozon.
    // Размер принта он видит на самом макете, и строка под мокапом только
    // занимает место.
    const base = {
      numberOrder: '48912345-0031',
      version: 1,
      shirtColor: 'Чёрный',
      shirtSizeLabel: 'XL',
      date: new Date('2026-09-28T10:00:00Z'),
      sides: [side()],
    };
    const usual = await render.renderSheet({ ...base, partner: true });
    const market = await render.renderSheet({
      ...base,
      partner: true,
      marketplace: true,
      sticker: '0311',
      article: 'JDM-1-1-black-XL',
    });
    expect(Buffer.compare(usual, market)).not.toBe(0);
  });
});
