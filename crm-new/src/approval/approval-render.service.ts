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
import { pickBackdrop } from './print-backdrop';
import { decodeOriginalName } from '../utils/original-name';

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

  Красная рамка рядом с принтом, на том же фоне. На листе клиента её нет:
  «отступ 7 см» и «размер 7 × 3» — разговор с производством, а не
  с покупателем.

  Кегль подбирается под длину: короткое «принт под сердцем» читается через
  стол, длинное мельчает, но на лист попадает целиком.
*/
const NOTE_TITLE = 'ПРИМЕЧАНИЕ';
const NOTE_PAD = 32;
const NOTE_TITLE_H = 58;
const NOTE_TEXT_MAX_H = 300;
const NOTE_SIZES = [64, 54, 46, 38, 32, 27];
/** Мельче этого примечание в колонке не пишем — отдаём ему всю ширину. */
const NOTE_COLUMN_MIN = 34;

/*
  Пометка на листе исполнителя. Два листа из одного макета похожи, и
  переслать клиенту не тот проще простого — поэтому лист сам говорит, чей он.
*/
const PARTNER_MARK = 'ДЛЯ ИСПОЛНИТЕЛЯ';
const PARTNER_MARK_HINT = 'клиенту не отправлять';
const PARTNER_MARK_W = 620;
const PARTNER_MARK_H = 124;

const STICKER_BG = '#bfdbfe';
const STICKER_BOX_W = 260;
const STICKER_BOX_H = 56;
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
   * Лист для исполнителя: на фоне рядом с принтом стоят сторона, размер
   * и примечание. Без признака — лист клиента, там только принт.
   */
  partner?: boolean;
  /** Примечание для исполнителя. На лист клиента не попадает никогда. */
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
 * Поэтому принт повторяется отдельной страницей — один, крупно, на фоне,
 * который подобран под него (см. pickBackdrop), и с подписанным реальным
 * размером печати. Первая страница при этом не меняется.
 *
 * Страниц столько, сколько сторон с принтом: у заказа с печатью на спине
 * будет три страницы — согласование, перед, спина.
 */
/*
  Поле страницы принта (26.12.2026, просьба владельца).

  Смотрят на листе именно сюда, поэтому всё, что нужно для печати, стоит
  прямо на фоне принта, на свободном месте рядом с ним: сторона, размер,
  примечание, номер и футболка. Клиенту показываем только сам принт
  и строку заказа.
*/
const FIELD_TOP = 256;
const FIELD_BOTTOM = SHEET_H - 56;
/** Просвет между полями лицевой стороны и спины. */
const FIELD_GAP = 28;
/** Отступ от края поля и между плашками на нём. */
const AREA_PAD = 36;
const AREA_GAP = 24;
/** Колонка слева от принта. */
const COLUMN_W = 660;
const COLUMN_CAPTION_H = 236;
const COLUMN_SIZE_H = 160;
const COLUMN_FACT_H = 100;
/** Плашка над широким принтом, когда сбоку места нет: сторона и размер. */
const CAPTION_H = 132;
/** Одна строка данных под принтом. */
const FACTS_LINE_H = 126;

/** Подпись над принтом. Сторону пишем словами, а не «лицевая/спина» мелко. */
const PRINT_CAPTIONS: Record<EnumApprovalSide, string> = {
  FRONT: 'ПРИНТ СПЕРЕДИ',
  BACK: 'ПРИНТ НА СПИНЕ',
};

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

    // Последняя страница — принты: у каждого своё поле с фоном под него.
    if (printSides.length > 0) {
      const pageTop = SHEET_H * sides.length;
      const fields = printFields(
        printSides.length,
        input.clientItem ? CLIENT_ITEM_SHIFT : 0,
      );
      const areas = await Promise.all(
        printSides.map((side, index) =>
          this.composePrintArea(input, side, fields[index]),
        ),
      );
      composites.push(
        ...areas.flat().map((layer) => ({
          ...layer,
          top: (layer.top ?? 0) + pageTop,
        })),
      );
      layers.push({
        input: Buffer.from(this.buildPrintsPageLayer(input, printSides, pages)),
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
      input.partner ? partnerMark() : '',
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

    const rows: [string, string][] = !input.partner
      ? clientFacts(input, side).map(({ label, value }) => [label, value])
      : input.clientItem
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
    if (!input.partner) {
      // Клиенту — только то, что он проверяет: см. clientFacts.
    } else if (input.marketplace) {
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
    if (input.partner) rows.push(['Дата', formatDate(input.date)]);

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
   * Поле одного принта: фон, сам принт и плашки на свободном месте.
   *
   * Слои идут снизу вверх, координаты — от верха страницы принтов.
   */
  private async composePrintArea(
    input: RenderSheetInput,
    side: RenderSideInput,
    field: Box,
  ): Promise<sharp.OverlayOptions[]> {
    const printBuf = await this.storage.readPrint(side.state.printFile!);
    const [backdrop, meta] = await Promise.all([
      pickBackdrop(printBuf),
      sharp(printBuf).metadata(),
    ]);
    const facts = input.partner ? sheetFacts(input) : clientFacts(input, side);
    const area = await planPrintArea({
      width: field.width,
      height: field.height,
      ratio: (meta.width ?? 1) / (meta.height ?? 1),
      partner: Boolean(input.partner),
      note: input.note,
      facts: facts.length,
    });
    const fitted = await sharp(printBuf)
      .resize(area.print.width, area.print.height, {
        fit: 'inside',
        withoutEnlargement: false,
      })
      .png()
      .toBuffer({ resolveWithObject: true });

    const layers: sharp.OverlayOptions[] = [
      { input: Buffer.from(backdropLayer(field, backdrop)), left: 0, top: 0 },
      {
        input: fitted.data,
        left: Math.round(
          area.print.left + (area.print.width - fitted.info.width) / 2,
        ),
        top: Math.round(
          area.print.top + (area.print.height - fitted.info.height) / 2,
        ),
      },
      {
        input: Buffer.from(printAreaPlates(field, area, side, facts)),
        left: 0,
        top: 0,
      },
    ];
    if (area.note) {
      const { block, box } = area.note;
      layers.push(
        { input: Buffer.from(block.frame), left: box.left, top: box.top },
        {
          input: block.text,
          left: box.left + NOTE_PAD,
          top: box.top + NOTE_PAD + NOTE_TITLE_H,
        },
      );
    }
    return layers.map((layer) => ({
      ...layer,
      left: (layer.left ?? 0) + field.left,
      top: (layer.top ?? 0) + field.top,
    }));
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
      input.partner ? partnerMark() : '',
    );

    // На этой странице печатник и работает — значит предупреждение нужно
    // здесь в первую очередь, а не только на страницах сторон.
    if (input.clientItem) {
      parts.push(clientItemBanner(PADDING, 246, CONTENT_W));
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
 * Поля принтов на странице.
 *
 * Один принт занимает всю ширину листа — именно ради этого лист и стал
 * альбомным. Два делят её пополам: слева перед, справа спина, в том же
 * порядке, что и страницы сторон. Порядок важнее симметрии: перепутанные
 * местами принты означают футболку с чужим рисунком на спине.
 */
export function printFields(count: number, shift = 0): Box[] {
  const width = Math.floor((CONTENT_W - FIELD_GAP * (count - 1)) / count);
  return Array.from({ length: count }, (_, index) => ({
    left: PADDING + index * (width + FIELD_GAP),
    top: FIELD_TOP + shift,
    width,
    height: FIELD_BOTTOM - FIELD_TOP - shift,
  }));
}

type NoteBlock = NonNullable<Awaited<ReturnType<typeof noteBlock>>>;

/** Где что стоит внутри поля. Координаты — от его левого верхнего угла. */
export interface PrintArea {
  print: Box;
  /** Подписи колонкой сбоку от принта; иначе — над ним и под ним. */
  column: boolean;
  caption: Box | null;
  size: Box | null;
  note: { block: NoteBlock; box: Box } | null;
  facts: Box;
}

/**
 * Раскладка поля.
 *
 * Обычный принт по высоте упирается в поле, и сбоку от него пусто — туда
 * и встают подписи, колонкой. Широкому («PAPA») сбоку не потесниться: ему
 * подписи ставим сверху и снизу. Выбираем то, где принт выходит крупнее.
 * Длинное примечание в колонке измельчало бы — ему тоже отдаём ширину.
 */
export async function planPrintArea(params: {
  width: number;
  height: number;
  ratio: number;
  partner: boolean;
  note?: string | null;
  facts: number;
}): Promise<PrintArea> {
  const { width, height, ratio, partner } = params;
  const inner = width - AREA_PAD * 2;
  const wide = width > 1500;

  // Подписи сверху и снизу.
  const factsH = FACTS_LINE_H * (wide ? 1 : 2);
  const below: Box = {
    left: AREA_PAD,
    top: height - AREA_PAD - factsH,
    width: inner,
    height: factsH,
  };
  let top = AREA_PAD;
  let caption: Box | null = null;
  let note: PrintArea['note'] = null;
  if (partner) {
    caption = { left: AREA_PAD, top, width: inner, height: CAPTION_H };
    top += CAPTION_H + AREA_GAP;
    const block = await noteBlock(params.note, inner, NOTE_TEXT_MAX_H);
    if (block) {
      note = {
        block,
        box: { left: AREA_PAD, top, width: inner, height: block.height },
      };
      top += block.height + AREA_GAP;
    }
  }
  const stacked: PrintArea = {
    column: false,
    caption,
    size: null,
    note,
    facts: below,
    print: {
      left: AREA_PAD,
      top,
      width: inner,
      height: below.top - AREA_GAP - top,
    },
  };
  if (!partner || !wide) return stacked;

  // Подписи колонкой слева от принта.
  const columnFactsH = 34 + params.facts * COLUMN_FACT_H;
  const factsTop = height - AREA_PAD - columnFactsH;
  const sizeTop = factsTop - AREA_GAP - COLUMN_SIZE_H;
  const noteTop = AREA_PAD + COLUMN_CAPTION_H + AREA_GAP;
  const block = await noteBlock(
    params.note,
    COLUMN_W,
    sizeTop - AREA_GAP - noteTop - NOTE_PAD * 2 - NOTE_TITLE_H,
    NOTE_COLUMN_MIN,
  );
  const printLeft = AREA_PAD * 2 + COLUMN_W;
  const side: PrintArea = {
    column: true,
    caption: {
      left: AREA_PAD,
      top: AREA_PAD,
      width: COLUMN_W,
      height: COLUMN_CAPTION_H,
    },
    size: {
      left: AREA_PAD,
      top: sizeTop,
      width: COLUMN_W,
      height: COLUMN_SIZE_H,
    },
    note: block && {
      block,
      box: {
        left: AREA_PAD,
        top: noteTop,
        width: COLUMN_W,
        height: block.height,
      },
    },
    facts: {
      left: AREA_PAD,
      top: factsTop,
      width: COLUMN_W,
      height: columnFactsH,
    },
    print: {
      left: printLeft,
      top: AREA_PAD,
      width: width - AREA_PAD - printLeft,
      height: height - AREA_PAD * 2,
    },
  };
  const noteFits = Boolean(block) === Boolean(note);
  return noteFits &&
    fittedWidth(side.print, ratio) >= fittedWidth(stacked.print, ratio)
    ? side
    : stacked;
}

/** Какой ширины выйдет принт, вписанный в рамку. */
function fittedWidth(box: Box, ratio: number): number {
  return Math.min(box.width, box.height * ratio);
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

/** Фон поля: отдельным слоем, он ложится ПОД принт. */
function backdropLayer(field: Box, color: string): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${field.width}" height="${field.height}">` +
    `<rect x="1" y="1" width="${field.width - 2}" height="${field.height - 2}" rx="20" fill="${color}" stroke="${LINE}" stroke-width="2"/>` +
    `</svg>`
  );
}

interface SheetFact {
  label: string;
  value: string;
  /** Синяя плашка: это ищут на листе глазами, не читая. */
  mark?: boolean;
}

/**
 * Что видит клиент (26.12.2026, просьба владельца): номер, размер футболки
 * и размер принта. Стикер, артикул, принт и дата нужны производству, а цвет
 * видно на макете. Размер у каждой стороны свой.
 */
function clientFacts(
  input: RenderSheetInput,
  side: RenderSideInput,
): SheetFact[] {
  return [
    { label: 'Заказ №', value: input.numberOrder },
    input.clientItem
      ? { label: 'Изделие', value: 'Клиента' }
      : { label: 'Размер футболки', value: input.shirtSizeLabel },
    ...(side.state.printFile
      ? [
          {
            label: 'Размер принта',
            value: formatSizeCm(side.state.widthMm, side.state.heightMm),
          },
        ]
      : []),
  ];
}

/** Чей это заказ и на чём печатать. */
function sheetFacts(input: RenderSheetInput): SheetFact[] {
  return [
    { label: 'Заказ №', value: input.numberOrder },
    ...(input.sticker
      ? [{ label: STICKER_LABEL, value: `…${input.sticker}`, mark: true }]
      : []),
    // Своей футболки у такого заказа нет, и её цвет только запутал бы.
    input.clientItem
      ? { label: 'Изделие', value: 'Клиента' }
      : {
          label: 'Футболка',
          value: `${input.shirtColor} · ${input.shirtSizeLabel}`,
        },
    ...(input.article ? [{ label: 'Артикул', value: input.article }] : []),
    ...(input.print ? [{ label: 'Принт', value: input.print }] : []),
  ];
}

/** Все плашки поля одним слоем: они ложатся поверх фона, рядом с принтом. */
export function printAreaPlates(
  field: Box,
  area: PrintArea,
  side: RenderSideInput,
  facts: SheetFact[],
): string {
  const size = formatSizeCm(side.state.widthMm, side.state.heightMm);
  const dpi = printDpi(side.state.printWidthPx, side.state.widthMm);
  const details = [
    dpi ? `${dpi} dpi` : null,
    side.state.printOriginalName
      ? shorten(decodeOriginalName(side.state.printOriginalName), 30)
      : null,
  ]
    .filter((v): v is string => Boolean(v))
    .join('  ·  ');

  const parts: string[] = [];
  if (area.caption) {
    parts.push(
      area.column
        ? columnCaption(area.caption, side.side)
        : printCaption(area.caption, side.side, size, details),
    );
  }
  if (area.size) {
    parts.push(
      plate(area.size),
      text('Размер печати', area.size.left + 32, area.size.top + 44, {
        size: 24,
        fill: MUTED,
      }),
      text(size, area.size.left + 32, area.size.top + 100, {
        size: fitSize(size, area.size.width - 64, 56),
        weight: 700,
      }),
      text(details, area.size.left + 32, area.size.top + 136, {
        size: 24,
        fill: MUTED,
      }),
    );
  }
  parts.push(
    area.column ? factsColumn(area.facts, facts) : factsRows(area.facts, facts),
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${field.width}" height="${field.height}">${parts.join('')}</svg>`;
}

/** Белая плашка; красная — там, где ошибаются чаще всего. */
function plate(box: Box, red = false): string {
  return (
    `<rect x="${box.left + 3}" y="${box.top + 3}" width="${box.width - 6}" height="${box.height - 6}" rx="14"` +
    ` fill="${red ? BACK_BG : '#ffffff'}" stroke="${red ? BACK_INK : LINE}" stroke-width="${red ? 6 : 2}"/>`
  );
}

/**
 * Сторона печати в колонке — две крупные строки.
 *
 * Спина красная, как и метка на странице изделия: обычно печатают спереди,
 * и сторону пропускают.
 */
function columnCaption(box: Box, side: EnumApprovalSide): string {
  const back = side === 'BACK';
  const [first, ...rest] = PRINT_CAPTIONS[side].split(' ');
  return [
    plate(box, back),
    ...[first, rest.join(' ')].map((value, index) =>
      text(value, box.left + box.width / 2, box.top + 104 + index * 94, {
        size: 86,
        weight: 700,
        anchor: 'middle',
        fill: back ? BACK_INK : INK,
        spacing: 2,
      }),
    ),
  ].join('');
}

/** Плашка над широким принтом: слева сторона, справа размер печати. */
function printCaption(
  box: Box,
  side: EnumApprovalSide,
  size: string,
  details: string,
): string {
  const back = side === 'BACK';
  // У двусторонней печати плашка вдвое уже — и буквы мельче.
  const wide = box.width > 1500;
  const right = box.left + box.width - 32;
  return [
    plate(box, back),
    text(
      PRINT_CAPTIONS[side],
      box.left + 32,
      box.top + box.height / 2 + (wide ? 24 : 15),
      {
        size: wide ? 66 : 42,
        weight: 700,
        fill: back ? BACK_INK : INK,
        spacing: wide ? 2 : 0,
      },
    ),
    text(wide ? `Размер ${size}` : size, right, box.top + 70, {
      size: wide ? 58 : 42,
      weight: 700,
      anchor: 'end',
    }),
    text(details, right, box.top + 110, {
      size: wide ? 28 : 22,
      fill: MUTED,
      anchor: 'end',
    }),
  ].join('');
}

/**
 * Ширина строки жирным кеглем. SVG букв не измеряет, поэтому считаем по
 * числу знаков с запасом на широкую кириллицу.
 */
const boldWidth = (value: string, size: number) => value.length * size * 0.74;

/** Наибольший кегль, при котором строка встаёт в отведённую ширину. */
function fitSize(value: string, width: number, max: number): number {
  return Math.max(20, Math.min(max, Math.floor(width / boldWidth(value, 1))));
}

/** Данные заказа столбиком: подпись мелко, значение крупно под ней. */
function factsColumn(box: Box, facts: SheetFact[]): string {
  const x = box.left + 32;
  const parts = [plate(box)];
  facts.forEach(({ label, value, mark }, index) => {
    const y = box.top + 48 + index * COLUMN_FACT_H;
    const size = fitSize(value, box.width - 64, 44);
    if (mark) {
      parts.push(
        rect(x - 14, y + 10, boldWidth(value, size) + 28, 54, STICKER_BG),
      );
    }
    parts.push(
      text(label, x, y, { size: 24, fill: MUTED }),
      text(value, x, y + 52, { size, weight: 700 }),
    );
  });
  return parts.join('');
}

/** Данные заказа под принтом: в строку, а на узком поле — в две. */
function factsRows(box: Box, facts: SheetFact[]): string {
  const GAP = 56;
  const LABEL = 26;
  const lines = Math.round(box.height / FACTS_LINE_H);
  const perLine = Math.ceil(facts.length / lines);
  const parts = [plate(box)];
  for (let line = 0; line < lines; line++) {
    const row = facts.slice(line * perLine, (line + 1) * perLine);
    if (row.length === 0) break;
    const top = box.top + line * FACTS_LINE_H;
    const free = box.width - 64 - GAP * (row.length - 1);
    const widths = (size: number) =>
      row.map(({ label, value }) =>
        Math.max(boldWidth(value, size), label.length * LABEL * 0.66),
      );
    let size = 48;
    while (size > 22 && widths(size).reduce((sum, w) => sum + w, 0) > free) {
      size -= 1;
    }
    let x = box.left + 32;
    widths(size).forEach((width, index) => {
      const { label, value, mark } = row[index];
      if (mark) {
        parts.push(rect(x - 14, top + 50, width + 28, size + 20, STICKER_BG));
      }
      parts.push(
        text(label, x, top + 38, { size: LABEL, fill: MUTED }),
        text(value, x, top + 56 + size, { size, weight: 700 }),
      );
      x += width + GAP;
    });
  }
  return parts.join('');
}

/** Красная пометка в шапке листа исполнителя. */
function partnerMark(): string {
  const x = SHEET_W - PADDING - PARTNER_MARK_W;
  const middle = x + PARTNER_MARK_W / 2;
  return [
    `<rect x="${x}" y="78" width="${PARTNER_MARK_W}" height="${PARTNER_MARK_H}" rx="16"` +
      ` fill="${BACK_BG}" stroke="${BACK_INK}" stroke-width="5"/>`,
    text(PARTNER_MARK, middle, 138, {
      size: 48,
      weight: 700,
      anchor: 'middle',
      fill: BACK_INK,
      spacing: 1,
    }),
    text(PARTNER_MARK_HINT, middle, 180, {
      size: 30,
      weight: 700,
      anchor: 'middle',
      fill: BACK_INK,
    }),
  ].join('');
}

/** Длинное имя файла укорачиваем в середине: расширение важнее. */
function shorten(value: string, max: number): string {
  if (value.length <= max) return value;
  const tail = 9;
  return `${value.slice(0, max - tail - 1)}…${value.slice(-tail)}`;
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
async function noteBlock(
  value: string | null | undefined,
  boxWidth: number,
  maxTextHeight: number,
  minSize = 0,
) {
  const note = value?.trim().replace(/\n{3,}/g, '\n\n');
  if (!note) return null;

  const width = boxWidth - NOTE_PAD * 2;
  let fitted: Awaited<ReturnType<typeof noteText>> | null = null;
  for (const size of NOTE_SIZES.filter((value) => value >= minSize)) {
    fitted = await noteText(note, size, width);
    if (fitted.info.height <= maxTextHeight) break;
  }
  if (fitted && fitted.info.height > maxTextHeight) {
    // Вызывающий готов дать место пошире — мельчить незачем.
    if (minSize) return null;
    // Десятки коротких строк не влезают и мелко — уменьшаем картинку, но
    // не обрезаем: пропавший хвост примечания исполнитель не заметит.
    fitted = await sharp(fitted.data)
      .resize({ height: maxTextHeight })
      .png()
      .toBuffer({ resolveWithObject: true });
  }

  const height = NOTE_PAD * 2 + NOTE_TITLE_H + fitted!.info.height;
  return {
    height,
    text: fitted!.data,
    frame:
      `<svg xmlns="http://www.w3.org/2000/svg" width="${boxWidth}" height="${height}">` +
      `<rect x="3" y="3" width="${boxWidth - 6}" height="${height - 6}" rx="14"` +
      ` fill="${BACK_BG}" stroke="${BACK_INK}" stroke-width="6"/>` +
      text(NOTE_TITLE, NOTE_PAD, NOTE_PAD + 30, {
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
