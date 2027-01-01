import { newOrders, newOrderText } from './ozon-order-alert';
import type { OzonOrderView } from './ozon-orders.service';

const now = new Date('2027-01-05T12:00:00Z');

function posting(over: Partial<OzonOrderView> = {}): OzonOrderView {
  return {
    postingNumber: '0100000000-0001-1',
    orderNumber: '0100000000-0001',
    status: 'awaiting_packaging',
    group: 'to_ship',
    createdAt: '2027-01-05T11:00:00Z',
    shipmentDate: '2027-01-09T13:00:00Z',
    warehouse: 'Кастом Первомай',
    items: [
      {
        offerId: 'eyes-black-L',
        name: 'Футболка с принтом на заказ, черная',
        sku: '1',
        quantity: 1,
        price: 4050,
      },
    ],
    ...over,
  } as OzonOrderView;
}

describe('новые заказы Ozon', () => {
  it('берёт свежие и ещё не отгруженные', () => {
    const found = newOrders(
      [
        posting(),
        posting({ orderNumber: 'отменён', group: 'cancelled' }),
        posting({ orderNumber: 'уехал', group: 'in_transit' }),
        posting({ orderNumber: 'старый', createdAt: '2027-01-03T11:00:00Z' }),
        posting({ orderNumber: 'без даты', createdAt: null }),
      ],
      now,
    );
    expect([...found.keys()]).toEqual(['0100000000-0001']);
  });

  it('заказ из двух отправлений — одно сообщение', () => {
    const found = newOrders(
      [posting(), posting({ postingNumber: '0100000000-0001-2' })],
      now,
    );
    expect(found.size).toBe(1);
    expect(found.get('0100000000-0001')).toHaveLength(2);
  });
});

describe('текст о новом заказе', () => {
  it('принт на заказ: что за футболка, срок по Москве и что нужны данные', () => {
    expect(newOrderText('0100000000-0001', [posting()])).toBe(
      [
        '🛍 Новый заказ Ozon <code>0100000000-0001</code>',
        '',
        '<b>Чёрный, L — «Глаза»</b>',
        `<code>eyes-black-L</code>, ${(4050).toLocaleString('ru-RU')} ₽`,
        'Принт на заказ: нужны данные от покупателя',
        'Сдать до <b>09.01 в 16:00</b>',
        'Склад: Кастом Первомай',
      ].join('\n'),
    );
  });

  it('цвет, которого нет в артикуле, не угадывает', () => {
    const text = newOrderText('1', [
      posting({
        items: [
          {
            offerId: 'labrov-nadpis-L',
            name: 'Футболка с Лавровым, принт, мем',
            sku: '1',
            quantity: 2,
            price: 2990,
          },
        ],
      }),
    ]);
    expect(text).toContain('<b>L — Футболка с Лавровым</b> × 2 шт.');
    expect(text).toContain(`${(5980).toLocaleString('ru-RU')} ₽`);
    expect(text).not.toContain('нужны данные');
  });

  it('разметку из названия площадки обезвреживает', () => {
    const text = newOrderText('1', [
      posting({
        items: [
          { offerId: 'x-M', name: 'A <b>& B', sku: '1', quantity: 1, price: 1 },
        ],
      }),
    ]);
    expect(text).toContain('A &lt;b&gt;&amp; B');
  });
});
