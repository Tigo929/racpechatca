import { resolvePickupAddress } from './business';
import { buildClientMessage, type ClientMessageOrder } from './client-message';

/**
 * Адрес самовывоза в сообщении клиенту.
 *
 * Клиент едет по тому адресу, который мы написали. Ошибка здесь стоит
 * человеку поездки через весь город, а нам — заказа: разбираться он
 * будет уже стоя у чужого подъезда.
 */

const POINT =
  'ул. Верхняя Первомайская, 47, корп. 11, 2 подъезд, 3 этаж, 301 кабинет';
const SHELF =
  'Возле 301 кабинета стоит стеллаж, на нём коробка с вашим номером заказа.';

const photo = (username?: string) => ({
  productCategory: 'PHOTO',
  executor: username ? { username } : null,
});

describe('адрес самовывоза', () => {
  it('фото и футболки — наш пункт, с исполнителем и без него', () => {
    // Подтверждение уходит раньше, чем назначат исполнителя.
    expect(resolvePickupAddress(photo())).toBe(POINT);
    expect(resolvePickupAddress(photo('Tigran'))).toBe(POINT);
    expect(resolvePickupAddress(photo('Alexey_Semenov'))).toBe(POINT);
    expect(resolvePickupAddress({ productCategory: 'TSHIRT' })).toBe(POINT);
  });

  it('у Максима Кузьмина — Измайловский 7к2, но срочный всё равно из пункта', () => {
    const address = 'Измайловский проезд, 7к2, подъезд 1';
    expect(resolvePickupAddress(photo('Maxim_Kuzmin'))).toBe(address);
    expect(resolvePickupAddress(photo('Самогов'))).toBe(address);
    expect(resolvePickupAddress(photo('максим'))).toBe(address);
    expect(
      resolvePickupAddress({ ...photo('Maxim_Kuzmin'), isUrgent: true }),
    ).toBe(POINT);
  });

  it('холст забирают у подрядчика независимо от исполнителя', () => {
    expect(
      resolvePickupAddress({
        productCategory: 'CANVAS',
        executor: { username: 'Tigran' },
      }),
    ).toBe('Балашиха, улица Поповка, 7');
  });
});

describe('самовывоз в тексте клиенту', () => {
  const order = (patch: Partial<ClientMessageOrder> = {}) =>
    ({
      numberOrder: '20261230-001',
      createdAt: '2026-12-30T09:00:00.000Z',
      communicationPlatform: 'TELEGRAM',
      deliveryMethod: 'PICKUP',
      deliveryCost: 0,
      totalOrder: 1000,
      productCategory: 'PHOTO',
      items: [{ formatPaper: '10x15', quantity: 100, pricePosition: 1000 }],
      ...patch,
    }) as ClientMessageOrder;

  it('подтверждение: адрес до кабинета, про стеллаж ещё рано', () => {
    const text = buildClientMessage(order(), 'CONFIRMATION');
    expect(text).toContain(`📍 Самовывоз: ${POINT}\n`);
    expect(text).not.toContain('стеллаж');
  });

  it('готов: где стоит коробка с заказом', () => {
    expect(buildClientMessage(order(), 'READY')).toContain(
      `📍 Самовывоз: ул. Верхняя Первомайская, 47, корп. 11\n2 подъезд, 3 этаж\n📦 ${SHELF}\n`,
    );
  });

  it('стеллаж — только у нашего пункта и только при самовывозе', () => {
    const ready = (patch: Partial<ClientMessageOrder>) =>
      buildClientMessage(order(patch), 'READY');
    expect(ready({ productCategory: 'CANVAS' })).not.toContain('стеллаж');
    expect(ready({ executor: { username: 'Maxim_Kuzmin' } })).not.toContain(
      'стеллаж',
    );
    expect(ready({ deliveryMethod: 'OZON_PVZ' })).not.toContain('стеллаж');
  });
});
