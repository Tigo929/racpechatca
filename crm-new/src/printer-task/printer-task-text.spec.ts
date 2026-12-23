import { buildPrinterTaskText } from './printer-task-text';

describe('buildPrinterTaskText', () => {
  it('холст: номер, размер, количество, материал', () => {
    const text = buildPrinterTaskText({
      numberOrder: '20261208-060',
      isUrgent: false,
      canvasItems: [
        {
          formatCanvas: '50 × 70 см, синтетика',
          material: 'SYNTHETIC',
          quantity: 1,
          varnish: false,
          frame: false,
        },
      ],
    });
    expect(text).toBe(
      ['Заказ 20261208-060', '', '• Холст 50 × 70 см, синтетика — 1 шт'].join(
        '\n',
      ),
    );
  });

  it('материал из прайса дописывается, допы — следом', () => {
    const text = buildPrinterTaskText({
      numberOrder: '1',
      isUrgent: false,
      canvasItems: [
        {
          formatCanvas: '30×40 см',
          material: 'COTTON',
          quantity: 2,
          varnish: true,
          frame: true,
        },
      ],
    });
    expect(text).toContain(
      '• Холст 30×40 см — 2 шт, хлопок, лак глянцевый, багет',
    );
  });

  it('вид лака назван всегда: подрядчик переспрашивал, глянец или матовый', () => {
    const line = (varnish: boolean, varnishMatte: boolean) =>
      buildPrinterTaskText({
        numberOrder: '1',
        isUrgent: false,
        canvasItems: [
          {
            formatCanvas: '50 × 70 см, синтетика',
            material: 'SYNTHETIC',
            quantity: 1,
            varnish,
            varnishMatte,
            frame: false,
          },
        ],
      });
    expect(line(true, false)).toContain('— 1 шт, лак глянцевый');
    expect(line(true, true)).toContain('— 1 шт, лак матовый');
    // Лак не отметили — в задании его нет, даже если вид когда-то выбирали.
    expect(line(false, true)).not.toContain('лак');
  });

  it('срочный заказ из нескольких холстов — с пометкой и итогом', () => {
    const text = buildPrinterTaskText({
      numberOrder: '2',
      isUrgent: true,
      canvasItems: [
        {
          formatCanvas: 'Модульный холст 3 части',
          material: null,
          quantity: 1,
          varnish: false,
          frame: false,
        },
        {
          formatCanvas: '60×40 см',
          material: null,
          quantity: 3,
          varnish: false,
          frame: false,
        },
      ],
    });
    expect(text.startsWith('🔥 СРОЧНО')).toBe(true);
    expect(text).toContain('• Модульный холст 3 части — 1 шт');
    expect(text).toContain('Всего: 4 шт');
  });
});
