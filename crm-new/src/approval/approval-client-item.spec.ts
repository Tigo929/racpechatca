import {
  ApprovalRenderService,
  planPrintArea,
  printAreaPlates,
  printFields,
  type RenderSideInput,
} from './approval-render.service';

/**
 * Печать на изделии клиента — предупреждение на листе согласования.
 *
 * Было так: два поля в столбце данных, «Изделие — Клиента» и «Работа —
 * печать на изделии клиента». Написано верно, а работает плохо: лист
 * читают не построчно. Печатник берёт его со стола, смотрит на макет и
 * на размер печати, и две строки мелким шрифтом в углу находит уже
 * после того, как достал из стопки чистую футболку.
 *
 * Цена ошибки здесь другая, чем обычно. Испорченный наш бланк — это
 * бланк, напечатаем заново. Испорченная вещь, которую принёс человек,
 * не заменяется ничем: заказ из неё уже не спасти, и разговор об этом
 * будет не про деньги.
 *
 * Поэтому полоса во всю ширину, на каждой странице — страницы раскладывают
 * по столу поодиночке, и та, где предупреждения нет, снова выглядит как
 * обычный заказ.
 */

type Layers = {
  buildSidePageLayer: (
    input: unknown,
    side: unknown,
    index: number,
    pages: number,
  ) => string;
  buildPrintsPageLayer: (
    input: unknown,
    sides: unknown[],
    pages: number,
  ) => string;
};

const service = new ApprovalRenderService(null as never) as unknown as Layers;

const side = {
  side: 'FRONT',
  state: {
    widthMm: 200,
    heightMm: 250,
    printWidthPx: 2400,
    printOriginalName: 'print.png',
  },
};

const sheet = (clientItem: boolean) => ({
  numberOrder: '20261102-017',
  sticker: '0040',
  version: 2,
  shirtColor: 'Чёрная',
  shirtSizeLabel: 'L',
  clientItem,
  comment: null,
  date: new Date('2026-11-02T10:00:00Z'),
  sides: [side],
});

const WARNING = 'ПЕЧАТЬ НА ИЗДЕЛИИ КЛИЕНТА';

describe('лист согласования: изделие клиента', () => {
  it('предупреждение стоит на странице стороны', () => {
    const svg = service.buildSidePageLayer(sheet(true), side, 0, 2);
    expect(svg).toContain(WARNING);
  });

  it('и на странице принта — печатник работает именно с ней', () => {
    const svg = service.buildPrintsPageLayer(sheet(true), [side], 2);
    expect(svg).toContain(WARNING);
  });

  it('у обычного заказа его нет', () => {
    // Полоса на каждом листе перестала бы значить что-либо вовсе.
    const svg = service.buildSidePageLayer(sheet(false), side, 0, 2);
    expect(svg).not.toContain(WARNING);
    expect(svg).toContain('Размер футболки');
  });

  it('номер заказа не уезжает под полосу', () => {
    /*
      Первая попытка накрыла полосой строку «Заказ №» — то, без чего
      страница становится бесполезной картинкой. Строки данных обязаны
      начинаться ниже полосы.
    */
    const svg = service.buildSidePageLayer(sheet(true), side, 0, 2);
    const banner = svg.match(
      /<rect x="\d+" y="(\d+)" width="\d+" height="(\d+)"[^>]*fill="#fde68a"/,
    );
    expect(banner).toBeTruthy();
    const bannerBottom = Number(banner![1]) + Number(banner![2]);
    const orderRow = svg.match(/<text[^>]*y="(\d+)"[^>]*>Заказ №<\/text>/);
    expect(orderRow).toBeTruthy();
    expect(Number(orderRow![1])).toBeGreaterThan(bannerBottom);
  });

  it('светлая плашка с тёмным текстом, а не наоборот', () => {
    /*
      Лист печатают на обычном принтере, часто чёрно-белом. Тёмная плашка
      со светлым текстом превращается там в серое пятно, из которого слов
      не выбрать, — а это единственное предупреждение на листе.
    */
    const svg = service.buildSidePageLayer(sheet(true), side, 0, 2);
    expect(svg).toContain('fill="#fde68a"');
    expect(svg).toContain('stroke="#b45309"');
    const warningText = svg.slice(
      svg.indexOf(WARNING) - 200,
      svg.indexOf(WARNING),
    );
    expect(warningText).not.toContain('fill="#ffffff"');
  });
});

describe('сведения о заказе', () => {
  const printed = { ...side, state: { ...side.state, printFile: 'p.webp' } };
  const market = {
    ...sheet(false),
    marketplace: true,
    article: 'eyes-black-L',
    print: 'Фото клиента',
  };
  const production = ['Стикер', 'Цвет футболки', 'Артикул', 'Принт<', 'Дата'];

  it('клиент видит номер, размер футболки и размер принта, лишнего нет', () => {
    const svg = service.buildSidePageLayer(market, printed, 0, 2);
    expect(svg).toContain('20261102-017');
    expect(svg).toContain('Размер футболки');
    expect(svg).toContain('Размер принта');
    expect(svg).toContain('20 × 25 см');
    for (const label of production) expect(svg).not.toContain(label);
  });

  it('у исполнителя всё на месте', () => {
    const svg = service.buildSidePageLayer(
      { ...market, partner: true },
      printed,
      0,
      2,
    );
    for (const label of production) expect(svg).toContain(label);
  });
});

describe('поле принта', () => {
  const [field] = printFields(1);
  const facts = [
    { label: 'Заказ №', value: '20261102-017' },
    { label: 'Артикул', value: 'putin-black-vezet-durakam-XXL' },
  ];
  const back = { ...side, side: 'BACK' } as RenderSideInput;
  const plan = (over: Partial<Parameters<typeof planPrintArea>[0]> = {}) =>
    planPrintArea({
      width: field.width,
      height: field.height,
      ratio: 1.16,
      partner: true,
      note: 'Отступ от горловины 7 см',
      facts: facts.length,
      ...over,
    });

  it('исполнителю: сторона, размер и примечание стоят сбоку, на принт не заходят', async () => {
    const area = await plan();
    expect(area.column).toBe(true);
    const svg = printAreaPlates(field, area, back, facts);
    for (const value of ['ПРИНТ', 'НА СПИНЕ', '20 × 25 см', '20261102-017']) {
      expect(svg).toContain(`>${value}</text>`);
    }
    const boxes = [area.caption!, area.note!.box, area.size!, area.facts];
    boxes.forEach((box, index) => {
      expect(box.left + box.width).toBeLessThan(area.print.left);
      expect(box.top + box.height).toBeLessThan(field.height);
      // Сверху вниз и без наездов друг на друга.
      if (index) {
        const above = boxes[index - 1];
        expect(box.top).toBeGreaterThan(above.top + above.height);
      }
    });
  });

  it('широкому принту сбоку тесно — подписи встают над ним и под ним', async () => {
    const area = await plan({ ratio: 2.75 });
    expect(area.column).toBe(false);
    expect(area.note!.box.top).toBeGreaterThan(area.caption!.top);
    expect(area.print.top).toBeGreaterThan(
      area.note!.box.top + area.note!.box.height,
    );
    expect(area.facts.top).toBeGreaterThan(area.print.top + area.print.height);
  });

  it('длинное примечание не мельчает в колонке, а занимает всю ширину', async () => {
    const area = await plan({ note: 'Печатать строго по центру. '.repeat(14) });
    expect(area.column).toBe(false);
    expect(area.note!.box.width).toBeGreaterThan(2000);
  });

  it('клиенту — только принт и строка заказа, даже если есть примечание', async () => {
    const area = await plan({ partner: false });
    expect([area.caption, area.size, area.note]).toEqual([null, null, null]);
    const svg = printAreaPlates(field, area, back, facts);
    expect(svg).not.toContain('СПИНЕ');
    expect(svg).not.toContain('Размер');
    expect(svg).not.toContain('dpi');
    expect(svg).toContain('20261102-017');
  });

  it('две стороны: поля рядом, у каждой свои подписи', async () => {
    const [left, right] = printFields(2);
    expect(right.left).toBeGreaterThan(left.left + left.width);
    const area = await plan({ width: right.width });
    expect(area.caption).toBeTruthy();
    expect(area.print.height).toBeGreaterThan(300);
  });
});
