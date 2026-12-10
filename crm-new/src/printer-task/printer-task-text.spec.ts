import { buildPrinterTaskText } from './printer-task-text';

describe('buildPrinterTaskText', () => {
  it('номер, формат, количество, бумага и получение — без данных клиента', () => {
    const text = buildPrinterTaskText({
      numberOrder: '20261206-046',
      isUrgent: false,
      deliveryMethod: 'OZON_PVZ',
      items: [
        {
          formatPaper: 'Печать фото в стиле Polaroid',
          typePaper: 'GLOSS',
          quantity: 33,
        },
      ],
    });
    expect(text).toBe(
      [
        'Заказ 20261206-046',
        '',
        '• Печать фото в стиле Polaroid — 33 шт, глянцевая',
        '',
        'Получение: доставка (ПВЗ Ozon)',
      ].join('\n'),
    );
  });

  it('срочный заказ из нескольких позиций — с пометкой и итогом', () => {
    const text = buildPrinterTaskText({
      numberOrder: '1',
      isUrgent: true,
      deliveryMethod: 'PICKUP',
      items: [
        { formatPaper: '10×15', typePaper: 'MATTE', quantity: 2 },
        { formatPaper: '15×20', typePaper: 'GLOSS', quantity: 3 },
      ],
    });
    expect(text.startsWith('🔥 СРОЧНО')).toBe(true);
    expect(text).toContain('Всего: 5 шт');
    expect(text).toContain('Получение: самовывоз');
  });
});
