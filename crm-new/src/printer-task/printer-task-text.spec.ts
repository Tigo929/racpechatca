import { buildPrinterTaskText } from './printer-task-text';

describe('buildPrinterTaskText', () => {
  it('холст: номер, размер, количество, материал и получение — без данных клиента', () => {
    const text = buildPrinterTaskText({
      numberOrder: '20261208-060',
      isUrgent: false,
      deliveryMethod: 'PICKUP',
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
      [
        'Заказ 20261208-060',
        '',
        '• Холст 50 × 70 см, синтетика — 1 шт',
        '',
        'Получение: самовывоз',
      ].join('\n'),
    );
  });

  it('материал из прайса дописывается, допы — следом', () => {
    const text = buildPrinterTaskText({
      numberOrder: '1',
      isUrgent: false,
      deliveryMethod: 'PRODUCTION_MSK',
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
    expect(text).toContain('• Холст 30×40 см — 2 шт, хлопок, лак, багет');
    expect(text).toContain('Получение: доставка по Москве (в пределах МКАД)');
  });

  it('срочный заказ из нескольких холстов — с пометкой и итогом', () => {
    const text = buildPrinterTaskText({
      numberOrder: '2',
      isUrgent: true,
      deliveryMethod: null,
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
    expect(text).toContain('Получение: уточню');
  });
});
