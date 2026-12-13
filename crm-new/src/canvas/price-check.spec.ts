import { CANVAS_SIZES, calcCanvasUnitPrice } from '../scenarios/products/canvas.pricing';

/**
 * Сверка прайса с розничным прайс-листом производства (синтетика,
 * подрамник 2 см) с нашей наценкой +30 % (с 13.12.2026).
 *
 * Цены — то единственное, что нельзя проверить взглядом на интерфейс:
 * ошибка в одной цифре выглядит как обычное число и всплывает уже
 * в заказе. Поэтому контрольные точки закреплены тестом: восемь строк
 * из прайс-листа, включая обе границы диапазона.
 */
describe('прайс на холст', () => {
  const byKey = new Map(CANVAS_SIZES.map((s) => [s.key, s.price]));

  it.each([
    ['20x30', 820],  // розница 630 × 1,3
    ['20x40', 1000],  // розница 770 × 1,3
    ['30x40', 1220],  // розница 940 × 1,3
    ['40x50', 1650],  // розница 1270 × 1,3
    ['50x70', 2380],  // розница 1830 × 1,3
    ['60x90', 3200],  // розница 2460 × 1,3
    ['80x100', 4040],  // розница 3110 × 1,3
    ['100x200', 8410],  // розница 6470 × 1,3
  ])('%s стоит %i ₽', (key, price) => {
    expect(byKey.get(key as string)).toBe(price);
  });

  it('в прайсе 46 размеров и ключи не повторяются', () => {
    expect(CANVAS_SIZES).toHaveLength(46);
    expect(new Set(CANVAS_SIZES.map((s) => s.key)).size).toBe(46);
  });

  it('самый дешёвый холст — 820 ₽, самый дорогой — 8410 ₽', () => {
    const prices = CANVAS_SIZES.map((s) => s.price);
    expect(Math.min(...prices)).toBe(820);
    expect(Math.max(...prices)).toBe(8410);
  });

  it('цена без опций равна цене из прайса', () => {
    expect(
      calcCanvasUnitPrice({ sizeKey: '30x40', material: 'MATTE', frame: 'NONE' }),
    ).toBe(1220);
  });

  it('разрешение считается под 150 dpi', () => {
    const size = CANVAS_SIZES.find((x) => x.key === '30x40');
    expect(size?.minPixels).toEqual({ width: 1772, height: 2362 });
  });
});
