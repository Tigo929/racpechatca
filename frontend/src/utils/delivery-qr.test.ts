import { needsDeliveryQr } from './delivery-qr';

it('поле есть только при доставке в пункт Ozon', () => {
  expect(needsDeliveryQr({ deliveryMethod: 'OZON_PVZ' })).toBe(true);
  expect(needsDeliveryQr({ deliveryMethod: 'PICKUP' })).toBe(false);
  expect(needsDeliveryQr({ deliveryMethod: 'YANDEX_PVZ', deliveryQrFile: null })).toBe(false);
});

it('уже приложенный QR виден и после смены доставки, чтобы его убрать', () => {
  expect(needsDeliveryQr({ deliveryMethod: 'PICKUP', deliveryQrFile: 'qr-1.png' })).toBe(true);
});

it('у заказа с маркетплейса поля нет', () => {
  expect(needsDeliveryQr({ deliveryMethod: 'OZON_PVZ', isMarketplacePrint: true })).toBe(false);
});
