import type { ClientMessageOrder } from './client-message';
import { buildUrgentDeliveryAsk } from './urgent-delivery-ask';

const order = (patch: Partial<ClientMessageOrder> = {}): ClientMessageOrder =>
  ({
    numberOrder: '20261217-156',
    communicationPlatform: 'MAX',
    deliveryMethod: 'PICKUP',
    productCategory: 'PHOTO',
    isUrgent: true,
    items: [{ formatPaper: '10x15', quantity: 103, pricePosition: 1030 }],
    ...patch,
  }) as ClientMessageOrder;

describe('вопрос о доставке срочного заказа', () => {
  it('называет все три способа: самовывоз, Ozon и курьера', () => {
    const text = buildUrgentDeliveryAsk(order(), 300);
    expect(text).toContain('20261217-156');
    expect(text).toContain(
      'Верхняя Первомайская, 47, корп. 11, 2 подъезд, 3 этаж, 301 кабинет. Забрать',
    );
    expect(text).toContain('Пункт выдачи Ozon — 300 ₽');
    expect(text).toContain('Яндекс Курьер или Достависта');
    expect(text).toContain('за ваш счёт');
  });

  it('фото от 1 200 ₽ — доставка Ozon бесплатно, как обещает сайт', () => {
    const text = buildUrgentDeliveryAsk(
      order({
        urgencyFee: 360,
        items: [{ formatPaper: '10x15', quantity: 120, pricePosition: 1200 }],
      }),
      300,
    );
    expect(text).toContain('Пункт выдачи Ozon — бесплатно');
  });

  it('срочность в порог не входит, у футболки порога нет', () => {
    expect(buildUrgentDeliveryAsk(order({ urgencyFee: 309 }), 300)).toContain(
      'Ozon — 300 ₽',
    );
    const tshirt = order({
      productCategory: 'TSHIRT',
      items: [],
      tshirtItems: [{ color: 'белый', size: 'L', pricePosition: 2400 }],
    });
    expect(buildUrgentDeliveryAsk(tshirt, 300)).toContain('Ozon — 300 ₽');
  });

  it('телефон и пункт не переспрашивает, если они уже есть', () => {
    expect(buildUrgentDeliveryAsk(order(), 300)).toContain('номер телефона');
    expect(
      buildUrgentDeliveryAsk(order({ note: 'Телефон: +7 900 000-00-00' }), 300),
    ).not.toContain('номер телефона');
    expect(
      buildUrgentDeliveryAsk(
        order({ pickupPointAddress: 'Москва, Ленина, 1' }),
        300,
      ),
    ).toContain('Отправим в ваш пункт: Москва, Ленина, 1');
  });

  it('в Telegram номер копируется нажатием, разметки звёздочками нет', () => {
    const text = buildUrgentDeliveryAsk(
      order({ communicationPlatform: 'TELEGRAM' }),
      300,
    );
    expect(text).toContain('`20261217-156`');
    expect(text).not.toContain('**');
  });
});
