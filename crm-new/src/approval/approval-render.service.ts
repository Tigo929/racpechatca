import {
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import sharp from 'sharp';
import type { EnumApprovalSide } from 'src/generated/prisma/enums';
import {
  formatSizeCm,
  printRect,
  rotatedBounds,
  type PrintAreaCalibration,
} from './approval-geometry';
import type { ApprovalSideState } from './approval-state';
import { ApprovalStorageService } from './approval-storage.service';

/**
 * Отрисовка листа согласования.
 *
 * Рендер серверный, а не браузерный, намеренно: итоговый файл уходит клиенту
 * и на производство, поэтому он не должен зависеть от того, какой у сотрудника
 * браузер, экран и масштаб системы. Браузер во время работы показывает
 * то же самое в уменьшенном виде — но файл собирается здесь и в полном
 * разрешении.
 */

/**
 * Лист A4 АЛЬБОМНОЙ ориентации при 200 dpi.
 *
 * Был книжный, стал альбомный — из-за принтов. Принт на футболке чаще
 * широкий и низкий («PAPA» — 28 × 10 см), и на книжной странице он
 * занимал узкую полосу посередине, а сверху и снизу оставалось пустое
 * место. Печатник смотрит именно на принт, и ему нужен размер на экране,
 * а не поля.
 */
const SHEET_W = 2339;
const SHEET_H = 1654;
const PADDING = 90;
const CONTENT_W = SHEET_W - PADDING * 2;

/**
 * Страница стороны: мокап слева, данные заказа справа.
 *
 * Фотография изделия вертикальная, и на альбомной странице она занимает
 * левую треть, оставляя место под подписи. На книжной они стояли друг под
 * другом, и половина данных уезжала под сгиб листа.
 */
const SIDE_MOCKUP_LEFT = PADDING;
const SIDE_MOCKUP_TOP = 250;
const SIDE_MOCKUP_W = 900;
const SIDE_MOCKUP_H = 1240;

const INFO_X = PADDING + SIDE_MOCKUP_W + 150;
const INFO_TOP = 330;
const ROW_H = 76;
const LABEL_X = INFO_X;
const VALUE_X = INFO_X + 430;

/**
 * Шрифт листа. DejaVu ставится в образ бэкенда (см. Dockerfile) — в alpine
 * своих шрифтов нет, и без него кириллица превратилась бы в пустые квадраты.
 * Дальше по списку — то, что найдётся на машине разработчика под Windows.
 */
const FONT = "'DejaVu Sans','Roboto','Segoe UI','Arial',sans-serif";

const INK = '#111827';
const MUTED = '#6b7280';
/** Плашка стикера: синий фон, чёрный текст — просили именно так. */
/*
  Плашка «изделие клиента».

  Цвет светлый, а текст почти чёрный — не наоборот. Лист печатают на
  обычном принтере, часто чёрно-белом: тёмная плашка со светлым текстом
  превращается там в серое пятно, из которого слов не выбрать. По той же
  причине у плашки есть обводка: в оттенках серого она и остаётся тем,
  что отличает предупреждение от фона.
*/
const CLIENT_ITEM_BG = '#fde68a';
const CLIENT_ITEM_BORDER = '#b45309';
const CLIENT_ITEM_H = 78;
const CLIENT_ITEM_TEXT = 'ПЕЧАТЬ НА ИЗДЕЛИИ КЛИЕНТА · ЗАМЕНЫ НЕТ';
/** На столько уезжают строки данных, когда над ними встаёт полоса. */
const CLIENT_ITEM_SHIFT = 108;

/*
  Метка «принт на спине» (25.12.2026, просьба владельца).

  Обычно печатают на груди, и слово «Спина» под фотографией исполнитель
  пропускал. Справа под данными заказа всё равно пусто: метка стоит там,
  у нижнего края.
  Буквы красные на светлом, а не белые на красном: на чёрно-белом принтере
  сплошная заливка стала бы серым пятном.
*/
const BACK_INK = '#dc2626';
const BACK_BG = '#fef2f2';
const BACK_MARK_H = 320;

/*
  Примечание для исполнителя (25.12.2026, просьба владельца).

  Красная рамка над принтом, на странице, по которой и печатают. Клиенту
  уходит такой же лист без неё: «отступ 7 см» и «размер 7 × 3» — разговор
  с производством, а не с покупателем.

  Кегль подбирается под длину: короткое «принт под сердцем» читается через
  стол, длинное мельчает, но на лист попадает целиком.
*/
const NOTE_TITLE = 'ПРИМЕЧАНИЕ К ЗАКАЗУ';
const NOTE_TOP = 250;
const NOTE_PAD = 36;
const NOTE_TITLE_H = 58;
const NOTE_TEXT_MAX_H = 380;
const NOTE_SIZES = [64, 54, 46, 38, 32, 27];
/** Просвет между рамкой примечания и полем принта — сверх обычного отступа. */
const NOTE_GAP = 24;

const STICKER_BG = '#bfdbfe';
const STICKER_BOX_W = 260;
const STICKER_BOX_H = 56;
/** На странице принта в плашке ещё и слово «Стикер» — ей нужно больше места. */
const STICKER_WIDE_W = 370;
const STICKER_LABEL = 'Стикер';
const LINE = '#d1d5db';

export interface RenderSideInput {
  side: EnumApprovalSide;
  state: ApprovalSideState;
  template: PrintAreaCalibration & {
    imageFile: string | null;
    imageWidth: number | null;
    imageHeight: number | null;
  };
}

export interface RenderSheetInput {
  /**
   * Номер, которым заказ назван на листе. У заказа с маркетплейса это номер
   * площадки: лист смотрит покупатель, и наш внутренний номер ему ничего
   * не говорит. Кто именно его выбирает — см. displayOrderNumber.
   */
  numberOrder: string;
  /**
   * Последние цифры стикера на посылке — только у заказов с площадки.
   *
   * Лист согласования у такого заказа читает не покупатель, а печатник:
   * он печатает футболку и кладёт её к нужной коробке. Полный номер
   * отправления на столе упаковки не сверяют, сверяют хвост — его видно
   * с расстояния вытянутой руки.
   */
  sticker?: string | null;
  /**
   * Артикул площадки у этой позиции: «JDM-1-1-black-S».
   *
   * Печатник сверяет его с карточкой Ozon — из цвета и размера артикул
   * обратно не собрать, в нём есть ещё код принта. Заменяет строку
   * с размером принта: размер виден на самом макете, а артикул больше
   * взять неоткуда.
   */
  article?: string | null;
  /** Принт, если печатаем не то, что названо в артикуле. */
  print?: string | null;
  /**
   * Лист заказа с площадки. Его читает печатник, а не покупатель, и часть
   * подписей ему не нужна: размер принта он видит на самом макете, а
   * согласовывать с ним нечего.
   */
  marketplace?: boolean;
  version: number;
  shirtColor: string;
  shirtSizeLabel: string;
  /** Печать на изделии заказчика: своей футболки в заказе нет. */
  clientItem?: boolean;
  /**
   * Примечание для исполнителя. Заполнено — лист рисуется для него, пусто —
   * для клиента. Клиентский лист с примечанием не бывает.
   */
  note?: string | null;
  date: Date;
  sides: RenderSideInput[];
}

/**
 * Страница принта — вторая страница листа.
 *
 * Зачем она нужна. На первой странице принт показан на фотографии футболки:
 * так его согласуют — видно, как вещь будет выглядеть. Но печатнику нужно
 * другое: что именно печатать. На мокапе принт занимает ладонь, лежит на
 * складках и под цветом ткани; мелкие надписи и тонкие линии на нём не
 * разобрать, а ошибиться в принте дороже, чем в цвете футболки.
 *
 * Поэтому принт повторяется отдельной страницей — один, крупно, на сером
 * поле (белый принт на белой бумаге иначе не виден) и с подписанным
 * реальным размером печати. Первая страница при этом не меняется.
 *
 * Страниц столько, сколько сторон с принтом: у заказа с печатью на спине
 * будет три страницы — согласование, перед, спина.
 */
// Поля принтов начинаются ниже линии заголовка: над каждым стоит подпись
// стороны, и ей нужно место, иначе она ложится прямо на линию.
const PRINTS_TOP = 320;
const PRINTS_BOX_H = 1030;
/** Серое поле под принтом: без него белый принт на листе не разглядеть. */
const PRINT_BACKDROP = '#eef1f5';
/** Отступ принта от края своего поля — чтобы он не упирался в рамку. */
const PRINT_INSET = 40;

const SIDE_LABELS: Record<EnumApprovalSide, string> = {
  FRONT: 'Лицевая сторона',
  BACK: 'Спина',
};

@Injectable()
export class ApprovalRenderService {
  private readonly logger = new Logger(ApprovalRenderService.name);

  constructor(private readonly storage: ApprovalStorageService) {}

  /**
   * Фотография мокапа с наложенным принтом, в полном разрешении фотографии.
   *
   * Наложение здесь простое — принт кладётся поверх ткани (уровень 1 по ТЗ).
   * Точка расширения для реалистичного режима — блок composite ниже: чтобы
   * принт лёг по складкам, туда добавится карта смещения и маска теней, а
   * геометрия и всё остальное останутся прежними.
   */
  async composeMockup(input: RenderSideInput): Promise<Buffer> {
    const { state, template } = input;
    if (!template.imageFile) {
      throw new InternalServerErrorException('У шаблона мокапа нет фотографии');
    }

    const mockupBuf = await this.storage.readMockup(template.imageFile);
    const meta = await sharp(mockupBuf).metadata();
    const mockupW = meta.width ?? 0;
    const mockupH = meta.height ?? 0;
    if (!mockupW || !mockupH) {
      throw new InternalServerErrorException('Фотография мокапа повреждена');
    }

    if (!state.printFile) return mockupBuf;

    const calibration = scaleCalibration(template, mockupW);
    const rect = printRect(state, calibration);
    const width = Math.max(1, Math.round(rect.width));
    const height = Math.max(1, Math.round(rect.height));

    const printBuf = await this.storage.readPrint(state.printFile);

    // fit: 'fill' здесь безопасен: ширина и высота уже посчитаны из
    // физического размера, а пропорции принта держит сам редактор.
    let overlay = await sharp(printBuf)
      .resize(width, height, { fit: 'fill' })
      .png()
      .toBuffer();
    let overlayW = width;
    let overlayH = height;

    if (state.rotation) {
      const rotated = await sharp(overlay)
        .rotate(state.rotation, {
          background: { r: 0, g: 0, b: 0, alpha: 0 },
        })
        .png()
        .toBuffer({ resolveWithObject: true });
      overlay = rotated.data;
      overlayW = rotated.info.width;
      overlayH = rotated.info.height;
    }

    const bounds = rotatedBounds(rect, state.rotation);
    const left = Math.round(bounds.left);
    const top = Math.round(bounds.top);

    // Принт может свисать за край фотографии — выход за зону мы разрешаем.
    // sharp такой композит не принимает, поэтому невидимую часть отрезаем
    // сами и кладём только то, что попадает в кадр.
    const srcLeft = Math.max(0, -left);
    const srcTop = Math.max(0, -top);
    const dstLeft = Math.max(0, left);
    const dstTop = Math.max(0, top);
    const visibleW = Math.min(overlayW - srcLeft, mockupW - dstLeft);
    const visibleH = Math.min(overlayH - srcTop, mockupH - dstTop);
    if (visibleW <= 0 || visibleH <= 0) return mockupBuf;

    if (
      srcLeft > 0 ||
      srcTop > 0 ||
      visibleW !== overlayW ||
      visibleH !== overlayH
    ) {
      overlay = await sharp(overlay)
        .extract({
          left: srcLeft,
          top: srcTop,
          width: visibleW,
          height: visibleH,
        })
        .png()
        .toBuffer();
    }

    return sharp(mockupBuf)
      .composite([{ input: overlay, left: dstLeft, top: dstTop }])
      .png()
      .toBuffer();
  }

  /**
   * Готовый лист согласования.
   *
   * Страниц столько, сколько смыслов: по странице на каждую сторону изделия
   * и одна на принты. Односторонняя печать — две страницы: изделие с
   * принтом и сам принт. Двусторонняя — три: лицевая, спина и оба принта
   * вместе, чтобы печатник видел их рядом и не перепутал местами.
   *
   * Складывать всё на один лист было бы короче, но на нём ничего не найти:
   * мокап, данные заказа и два принта в одной куче читаются хуже, чем три
   * страницы с одной мыслью на каждой.
   *
   * Все страницы — в одном файле: лист уходит в Telegram одним изображением
   * и скачивается одной кнопкой. Отдельные файлы заставили бы человека
   * следить, что он взял все.
   */
  async renderSheet(input: RenderSheetInput): Promise<Buffer> {
    const sides = input.sides;
    const printSides = sides.filter((side) => side.state.printFile);
    const pages = sides.length + (printSides.length > 0 ? 1 : 0);
    if (pages === 0) {
      throw new InternalServerErrorException(
        'Согласование пустое: нечего печатать',
      );
    }

    /*
     * Предел Telegram: лист уходит туда фотографией, а у неё сумма сторон
     * не больше 10 000 точек. Альбомные страницы — 2339 в ширину, значит
     * потолок примерно четыре страницы (2339 + 6616 = 8955). Сторон у
     * изделия сейчас две, то есть максимум три страницы, — запас есть.
     * Появятся рукава — лист придётся слать документом, а не фотографией.
     */
    const sheetHeight = SHEET_H * pages;
    const composites: sharp.OverlayOptions[] = [];
    const layers: sharp.OverlayOptions[] = [];

    // Страницы сторон: мокап слева, данные заказа справа.
    for (const [index, side] of sides.entries()) {
      const pageTop = SHEET_H * index;
      const mockup = await this.composeMockup(side);
      const fitted = await sharp(mockup)
        .resize(SIDE_MOCKUP_W, SIDE_MOCKUP_H, {
          fit: 'inside',
          withoutEnlargement: false,
        })
        .png()
        .toBuffer({ resolveWithObject: true });
      composites.push({
        input: fitted.data,
        left: Math.round(
          SIDE_MOCKUP_LEFT + (SIDE_MOCKUP_W - fitted.info.width) / 2,
        ),
        top:
          Math.round(
            SIDE_MOCKUP_TOP + (SIDE_MOCKUP_H - fitted.info.height) / 2,
          ) + pageTop,
      });
      layers.push({
        input: Buffer.from(this.buildSidePageLayer(input, side, index, pages)),
        left: 0,
        top: pageTop,
      });
    }

    // Последняя страница — принты. Порядок слоёв важен: сначала серое поле,
    // на него принт, и только потом подписи, иначе поле закрыло бы оба.
    if (printSides.length > 0) {
      const pageTop = SHEET_H * sides.length;
      const bannerShift = input.clientItem ? CLIENT_ITEM_SHIFT : 0;
      const note = await noteBlock(input.note, NOTE_TOP + bannerShift);
      const boxes = printBoxes(
        printSides.length,
        bannerShift + (note ? note.height + NOTE_GAP : 0),
      );
      if (note) {
        composites.push(
          { input: Buffer.from(note.frame), left: 0, top: pageTop },
          {
            input: note.text,
            left: note.textLeft,
            top: pageTop + note.textTop,
          },
        );
      }
      for (const [index, side] of printSides.entries()) {
        const box = boxes[index];
        if (!box) break;
        composites.push({
          input: Buffer.from(backdropLayer(box)),
          left: 0,
          top: pageTop,
        });
        const printBuf = await this.storage.readPrint(side.state.printFile!);
        const fitted = await sharp(printBuf)
          .resize(box.width - PRINT_INSET * 2, box.height - PRINT_INSET * 2, {
            fit: 'inside',
            withoutEnlargement: false,
          })
          .png()
          .toBuffer({ resolveWithObject: true });
        composites.push({
          input: fitted.data,
          left: Math.round(box.left + (box.width - fitted.info.width) / 2),
          top:
            Math.round(box.top + (box.height - fitted.info.height) / 2) +
            pageTop,
        });
      }
      layers.push({
        input: Buffer.from(
          this.buildPrintsPageLayer(input, printSides, boxes, pages),
        ),
        left: 0,
        top: pageTop,
      });
    }

    composites.push(...layers);

    try {
      return await sharp({
        create: {
          width: SHEET_W,
          height: sheetHeight,
          channels: 4,
          background: '#ffffff',
        },
      })
        .composite(composites)
        .png()
        .toBuffer();
    } catch (error) {
      this.logger.error('Не удалось собрать лист согласования', error as Error);
      throw new InternalServerErrorException(
        'Не удалось сформировать файл согласования',
      );
    }
  }

  /**
   * Страница одной стороны изделия: как она будет выглядеть, и все данные
   * заказа рядом.
   *
   * Данные повторяются на каждой странице стороны намеренно. Страницы
   * печатают и раскладывают по столу поодиночке, и страница без номера
   * заказа и стикера становится бесполезной картинкой.
   */
  private buildSidePageLayer(
    input: RenderSheetInput,
    side: RenderSideInput,
    index: number,
    pages: number,
  ): string {
    const parts: string[] = [];

    parts.push(
      text('СОГЛАСОВАНИЕ ПЕЧАТИ', PADDING, 130, {
        size: 54,
        weight: 700,
        spacing: 2,
      }),
      text(
        `${SIDE_LABELS[side.side]} · заказ № ${input.numberOrder} · версия ${input.version} · страница ${index + 1} из ${pages}`,
        PADDING,
        192,
        { size: 30, fill: MUTED },
      ),
      line(PADDING, 228, SHEET_W - PADDING, 228),
      text(
        SIDE_LABELS[side.side],
        SIDE_MOCKUP_LEFT + SIDE_MOCKUP_W / 2,
        SIDE_MOCKUP_TOP + SIDE_MOCKUP_H + 70,
        { size: 36, weight: 600, anchor: 'middle' },
      ),
    );
    if (side.side === 'BACK') {
      parts.push(
        backMark(
          INFO_X - 16,
          SIDE_MOCKUP_TOP + SIDE_MOCKUP_H - BACK_MARK_H,
          SHEET_W - PADDING - INFO_X + 16,
        ),
      );
    }

    /*
      Полоса стоит над строками данных, а строки уезжают ниже на её высоту.

      Двигать макет изделия нельзя — он занимает лист по высоте целиком.
      А вот справа места в избытке: строк пять, и под ними пусто до самого
      низа листа. Без сдвига полоса накрывала строку «Заказ №» — номер
      заказа, то есть ровно то, без чего страница бесполезна.
    */
    const infoTop = input.clientItem ? INFO_TOP + CLIENT_ITEM_SHIFT : INFO_TOP;
    if (input.clientItem) {
      parts.push(
        clientItemBanner(INFO_X - 16, 248, SHEET_W - PADDING - INFO_X + 16),
      );
    }

    const rows: [string, string][] = input.clientItem
      ? [
          ['Заказ №', input.numberOrder],
          ...(input.sticker
            ? ([[STICKER_LABEL, `…${input.sticker}`]] as [string, string][])
            : []),
          // Изделие принёс клиент — цвет и размер футболки тут ни при чём,
          // на них печатник ориентироваться не должен. Строки «Работа»
          // здесь больше нет: то же самое крупно сказано полосой выше,
          // а освободившееся место уходит под размер печати.
          ['Изделие', 'Клиента'],
        ]
      : [
          ['Заказ №', input.numberOrder],
          ...(input.sticker
            ? ([[STICKER_LABEL, `…${input.sticker}`]] as [string, string][])
            : []),
          ['Цвет футболки', input.shirtColor],
          ['Размер футболки', input.shirtSizeLabel],
        ];
    if (input.marketplace) {
      // Размер печати подписан на странице принта, крупно. Здесь место
      // дороже отдать артикулу: его на макете нет, а найти по нему заказ
      // в кабинете площадки получится, по «20 × 25 см» — нет.
      if (input.article) rows.push(['Артикул', input.article]);
      if (input.print) rows.push(['Принт', input.print]);
    } else {
      rows.push([
        'Размер печати',
        formatSizeCm(side.state.widthMm, side.state.heightMm),
      ]);
    }
    rows.push(['Дата', formatDate(input.date)]);

    rows.forEach(([label, value], rowIndex) => {
      const y = infoTop + rowIndex * ROW_H;
      parts.push(text(label, LABEL_X, y, { size: 32, fill: MUTED }));
      if (label === STICKER_LABEL) {
        // Стикер — единственное, что ищут на листе глазами, не читая:
        // по нему готовую футболку кладут к нужной посылке. Плашка делает
        // его заметным через стол, а чёрный текст на синем остаётся
        // читаемым и на чёрно-белом принтере.
        parts.push(
          rect(VALUE_X - 16, y - 44, STICKER_BOX_W, STICKER_BOX_H, STICKER_BG),
          text(value, VALUE_X, y, { size: 42, weight: 700 }),
        );
        return;
      }
      parts.push(text(value, VALUE_X, y, { size: 34, weight: 600 }));
    });

    return `<svg xmlns="http://www.w3.org/2000/svg" width="${SHEET_W}" height="${SHEET_H}">${parts.join('')}</svg>`;
  }

  /**
   * Последняя страница: сами принты.
   *
   * У двусторонней печати они стоят рядом, слева перед и справа спина —
   * в том же порядке, в каком идут страницы сторон. Рядом, а не на разных
   * страницах, потому что перепутать их местами проще всего именно здесь,
   * и видеть оба сразу — защита от этого.
   */
  private buildPrintsPageLayer(
    input: RenderSheetInput,
    sides: RenderSideInput[],
    boxes: Box[],
    pages: number,
  ): string {
    const parts: string[] = [];
    const title = sides.length > 1 ? 'ПРИНТЫ ДЛЯ ПЕЧАТИ' : 'ПРИНТ ДЛЯ ПЕЧАТИ';

    parts.push(
      text(title, PADDING, 130, { size: 54, weight: 700, spacing: 2 }),
      text(
        `Заказ № ${input.numberOrder} · версия ${input.version} · страница ${pages} из ${pages}`,
        PADDING,
        192,
        { size: 30, fill: MUTED },
      ),
      line(PADDING, 228, SHEET_W - PADDING, 228),
    );

    // На этой странице печатник и работает — значит предупреждение нужно
    // здесь в первую очередь, а не только на страницах сторон.
    if (input.clientItem) {
      parts.push(clientItemBanner(PADDING, 238, CONTENT_W));
    }

    for (const [index, side] of sides.entries()) {
      const box = boxes[index];
      if (!box) break;
      const centerX = box.left + box.width / 2;
      const sizeLabel = formatSizeCm(side.state.widthMm, side.state.heightMm);
      const dpi = printDpi(side.state.printWidthPx, side.state.widthMm);
      const notes = [
        dpi ? `${dpi} dpi` : null,
        side.state.printOriginalName,
      ].filter((v): v is string => Boolean(v));

      parts.push(
        `<rect x="${box.left}" y="${box.top}" width="${box.width}" height="${box.height}" rx="12" fill="none" stroke="${LINE}" stroke-width="2"/>`,
        side.side === 'BACK'
          ? text('ПРИНТ НА СПИНЕ', centerX, box.top - 24, {
              size: 46,
              weight: 700,
              anchor: 'middle',
              fill: BACK_INK,
              spacing: 2,
            })
          : text(SIDE_LABELS[side.side], centerX, box.top - 26, {
              size: 34,
              weight: 600,
              anchor: 'middle',
              fill: MUTED,
            }),
        text(
          `Размер печати: ${sizeLabel}`,
          centerX,
          box.top + box.height + 80,
          {
            size: 50,
            weight: 700,
            anchor: 'middle',
          },
        ),
      );
      if (notes.length) {
        parts.push(
          text(notes.join('  ·  '), centerX, box.top + box.height + 134, {
            size: 28,
            fill: MUTED,
            anchor: 'middle',
          }),
        );
      }
    }

    const footer = [
      input.article ? `Артикул: ${input.article}` : null,
      input.print ? `Принт: ${input.print}` : null,
      `Заказ № ${input.numberOrder}`,
    ].filter((v): v is string => Boolean(v));
    parts.push(
      text(footer.join('  ·  '), PADDING, SHEET_H - 72, {
        size: 30,
        fill: MUTED,
      }),
    );

    if (input.sticker) {
      // Та же плашка, что на страницах сторон: по ней готовую вещь кладут
      // к нужной посылке, и искать её глазами должно быть одинаково легко.
      const boxLeft = SHEET_W - PADDING - STICKER_WIDE_W;
      const boxTop = SHEET_H - 112;
      parts.push(
        rect(boxLeft, boxTop, STICKER_WIDE_W, STICKER_BOX_H, STICKER_BG),
        text(
          `${STICKER_LABEL} …${input.sticker}`,
          boxLeft + STICKER_WIDE_W / 2,
          boxTop + 40,
          { size: 36, weight: 700, anchor: 'middle' },
        ),
      );
    }

    return `<svg xmlns="http://www.w3.org/2000/svg" width="${SHEET_W}" height="${SHEET_H}">${parts.join('')}</svg>`;
  }
}

/** Прямоугольник на странице: куда ложится принт и где его рамка. */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Куда встают принты на последней странице.
 *
 * Один занимает всю ширину листа — именно ради этого лист и стал альбомным.
 * Два делят её пополам: слева перед, справа спина, в том же порядке, что и
 * страницы сторон. Порядок важнее симметрии: перепутанные местами принты
 * означают футболку с чужим рисунком на спине.
 */
function printBoxes(count: number, shift = 0): Box[] {
  if (count <= 0) return [];
  /*
    Полоса «изделие клиента» и примечание занимают место над полем принта,
    и поле уезжает вниз ровно на их высоту. Нижний край при этом остаётся
    на месте — высота уменьшается на столько же: под полем подписаны
    размер печати и dpi, и сдвинуть их значило бы увести за край листа.
  */
  const top = PRINTS_TOP + shift;
  const height = PRINTS_BOX_H - shift;
  if (count === 1) {
    return [{ left: PADDING, top, width: CONTENT_W, height }];
  }
  const gap = 60;
  const width = Math.round((CONTENT_W - gap) / 2);
  return [
    { left: PADDING, top, width, height },
    { left: PADDING + width + gap, top, width, height },
  ];
}

/**
 * Калибровка под фактический размер фотографии.
 *
 * Зона печати задавалась в пикселях того файла, который был на момент
 * калибровки. Если фотографию заменили на другую по размеру, координаты
 * пересчитываются пропорционально — иначе рамка уехала бы, и никто не понял
 * бы почему.
 */
function scaleCalibration(
  template: PrintAreaCalibration & { imageWidth: number | null },
  actualWidth: number,
): PrintAreaCalibration {
  const reference = template.imageWidth ?? actualWidth;
  if (!reference || reference === actualWidth) return template;
  const k = actualWidth / reference;
  return {
    printAreaX: template.printAreaX * k,
    printAreaY: template.printAreaY * k,
    printAreaWidth: template.printAreaWidth * k,
    printAreaHeight: template.printAreaHeight * k,
    printAreaWidthMm: template.printAreaWidthMm,
    printAreaHeightMm: template.printAreaHeightMm,
  };
}

/** Серое поле под принт: отдельным слоем, потому что ложится ПОД изображение. */
function backdropLayer(box: Box): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SHEET_W}" height="${SHEET_H}">` +
    `<rect x="${box.left}" y="${box.top}" width="${box.width}" height="${box.height}" rx="12" fill="${PRINT_BACKDROP}"/>` +
    `</svg>`
  );
}

/**
 * Фактическая плотность печати. Ноль — размер или разрешение неизвестны;
 * в этом случае строку не печатаем вовсе: «0 dpi» читается как поломка.
 */
function printDpi(pixels: number, widthMm: number): number {
  if (pixels <= 0 || widthMm <= 0) return 0;
  return Math.round(pixels / (widthMm / 25.4));
}

function text(
  value: string,
  x: number,
  y: number,
  opts: {
    size?: number;
    weight?: number;
    fill?: string;
    anchor?: 'start' | 'middle' | 'end';
    spacing?: number;
  } = {},
): string {
  const anchor = opts.anchor ?? 'start';
  const spacing = opts.spacing ? ` letter-spacing="${opts.spacing}"` : '';
  return (
    `<text x="${x}" y="${y}" font-family="${FONT}" font-size="${opts.size ?? 30}"` +
    ` font-weight="${opts.weight ?? 400}" fill="${opts.fill ?? INK}"` +
    ` text-anchor="${anchor}"${spacing}>${escapeXml(value)}</text>`
  );
}

function rect(
  x: number,
  y: number,
  width: number,
  height: number,
  fill: string,
): string {
  return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="8" fill="${fill}"/>`;
}

/**
 * Полоса «печать на изделии клиента».
 *
 * Раньше это было двумя строками в столбце данных: «Изделие — Клиента»,
 * «Работа — печать на изделии клиента». Строки верные, но лист читают
 * не построчно: печатник берёт его со стола, смотрит на макет и на
 * размер печати. Две строки мелким шрифтом в углу он находит уже после
 * того, как достал из стопки чистую футболку.
 *
 * Цена ошибки здесь не как обычно. Испорченный наш бланк — это бланк;
 * испорченная вещь, которую принёс человек, не заменяется ничем, и
 * заказ из неё уже не спасти. Поэтому предупреждение вынесено в полосу
 * во всю ширину и повторяется на каждой странице: страницы раскладывают
 * по столу поодиночке, и та, на которой предупреждения нет, снова
 * выглядит как обычный заказ.
 */
function clientItemBanner(x: number, y: number, width: number): string {
  return [
    `<rect x="${x}" y="${y}" width="${width}" height="${CLIENT_ITEM_H}" rx="8"` +
      ` fill="${CLIENT_ITEM_BG}" stroke="${CLIENT_ITEM_BORDER}" stroke-width="4"/>`,
    text(CLIENT_ITEM_TEXT, x + width / 2, y + 52, {
      size: 38,
      weight: 700,
      anchor: 'middle',
      spacing: 1,
    }),
  ].join('');
}

/** Футболка со спины с красным принтом и крупные слова рядом. */
function backMark(x: number, y: number, width: number): string {
  const middle = y + BACK_MARK_H / 2;
  // Силуэт нарисован в квадрате 100 × 100, дальше его только увеличивают.
  const shirt =
    'M34 8 Q50 17 66 8 L78 12 L97 32 L84 45 L76 38 L76 93 L24 93 L24 38 L16 45 L3 32 L22 12 Z';
  const words = x + 330 + (width - 330 - 30) / 2;
  return [
    `<rect x="${x}" y="${y}" width="${width}" height="${BACK_MARK_H}" rx="24"` +
      ` fill="${BACK_BG}" stroke="${BACK_INK}" stroke-width="6"/>`,
    `<g transform="translate(${x + 50} ${middle - 125}) scale(2.5)">` +
      `<path d="${shirt}" fill="#ffffff" stroke="${INK}" stroke-width="2.4" stroke-linejoin="round"/>` +
      `<rect x="33" y="30" width="34" height="38" rx="3" fill="${BACK_INK}"/></g>`,
    text('ПРИНТ', words, middle - 14, {
      size: 104,
      weight: 700,
      anchor: 'middle',
      fill: BACK_INK,
      spacing: 4,
    }),
    text('НА СПИНЕ', words, middle + 104, {
      size: 104,
      weight: 700,
      anchor: 'middle',
      fill: BACK_INK,
      spacing: 4,
    }),
  ].join('');
}

function line(x1: number, y1: number, x2: number, y2: number): string {
  return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${LINE}" stroke-width="2"/>`;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Рамка с примечанием: сама рамка с заголовком — SVG, текст — картинкой.
 *
 * Строки переносит Pango по настоящей ширине букв. У SVG-текста переноса
 * нет, а считать его по числу знаков нельзя: «ШИРИНА ЩИТА» вдвое шире, чем
 * «лист для них», и строка уходила бы за край рамки.
 */
async function noteBlock(value: string | null | undefined, top: number) {
  const note = value?.trim().replace(/\n{3,}/g, '\n\n');
  if (!note) return null;

  const width = CONTENT_W - NOTE_PAD * 2;
  let fitted: Awaited<ReturnType<typeof noteText>> | null = null;
  for (const size of NOTE_SIZES) {
    fitted = await noteText(note, size, width);
    if (fitted.info.height <= NOTE_TEXT_MAX_H) break;
  }
  if (fitted && fitted.info.height > NOTE_TEXT_MAX_H) {
    // Десятки коротких строк не влезают и мелко — уменьшаем картинку, но
    // не обрезаем: пропавший хвост примечания исполнитель не заметит.
    fitted = await sharp(fitted.data)
      .resize({ height: NOTE_TEXT_MAX_H })
      .png()
      .toBuffer({ resolveWithObject: true });
  }

  const height = NOTE_PAD * 2 + NOTE_TITLE_H + fitted!.info.height;
  return {
    height,
    text: fitted!.data,
    textLeft: PADDING + NOTE_PAD,
    textTop: top + NOTE_PAD + NOTE_TITLE_H,
    frame:
      `<svg xmlns="http://www.w3.org/2000/svg" width="${SHEET_W}" height="${SHEET_H}">` +
      `<rect x="${PADDING}" y="${top}" width="${CONTENT_W}" height="${height}" rx="16"` +
      ` fill="${BACK_BG}" stroke="${BACK_INK}" stroke-width="6"/>` +
      text(NOTE_TITLE, PADDING + NOTE_PAD, top + NOTE_PAD + 30, {
        size: 34,
        weight: 700,
        fill: BACK_INK,
        spacing: 3,
      }) +
      `</svg>`,
  };
}

function noteText(value: string, size: number, width: number) {
  return sharp({
    text: {
      text: `<span foreground="${BACK_INK}">${escapeXml(value)}</span>`,
      font: `${FONT.replace(/'/g, '')} Bold ${size}`,
      width,
      wrap: 'word-char',
      rgba: true,
      // При 72 точках на дюйм кегль — это пиксели, как и во всём листе.
      dpi: 72,
    },
  })
    .png()
    .toBuffer({ resolveWithObject: true });
}

function formatDate(date: Date): string {
  return date.toLocaleDateString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}
