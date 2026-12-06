import { latestOzonDelivery, rememberedDeliveryPatch } from './delivery-memory';
import { buildClientMessage } from 'src/client-message/client-message';

const past = {
  pickupPointId: '123',
  pickupPointNumber: '266-52-18',
  pickupPointAddress: 'Москва, Перовское шоссе, 2к1',
  pickupPointSchedule: '10–22',
  recipientName: 'Анна',
  recipientPhone: '+79990000000',
};

describe('запомненная доставка Ozon', () => {
  it('пустой заказ Ozon ПВЗ получает пункт и получателя', () => {
    expect(
      rememberedDeliveryPatch({ deliveryMethod: 'OZON_PVZ' }, past),
    ).toEqual(past);
  });

  it('выбранный клиентом пункт не трогаем, дописываем только пустое', () => {
    const patch = rememberedDeliveryPatch(
      {
        deliveryMethod: 'OZON_PVZ',
        pickupPointId: '999',
        recipientPhone: '+71112223344',
      },
      past,
    );
    expect(patch).toEqual({ recipientName: 'Анна' });
  });

  it('другая доставка — ничего не подставляем', () => {
    expect(
      rememberedDeliveryPatch({ deliveryMethod: 'PICKUP' }, past),
    ).toBeNull();
  });

  it('берём самый свежий заказ с пунктом', () => {
    const orders = [
      {
        deliveryMethod: 'OZON_PVZ',
        pickupPointId: 'old',
        createdAt: new Date('2026-11-01'),
      },
      {
        deliveryMethod: 'OZON_PVZ',
        pickupPointId: 'new',
        createdAt: new Date('2026-12-01'),
      },
      { deliveryMethod: 'OZON_PVZ', createdAt: new Date('2026-12-05') },
      {
        deliveryMethod: 'PICKUP',
        pickupPointId: 'x',
        createdAt: new Date('2026-12-06'),
      },
    ];
    expect(latestOzonDelivery(orders)?.pickupPointId).toBe('new');
  });

  it('подтверждение показывает пункт и получателя', () => {
    const text = buildClientMessage(
      {
        numberOrder: '20261206-046',
        deliveryMethod: 'OZON_PVZ',
        productCategory: 'PHOTO',
        totalOrder: 795,
        ...past,
      },
      'CONFIRMATION',
    );
    expect(text).toContain(
      '📍 Доставка в Ozon ПВЗ: Москва, Перовское шоссе, 2к1 (пункт 266-52-18)',
    );
    expect(text).toContain('👤 Получатель: Анна, +79990000000');
    expect(text).not.toContain('сообщите удобный Ozon ПВЗ');
  });

  it('в сообщении о готовности блока нет', () => {
    const text = buildClientMessage(
      { numberOrder: '1', deliveryMethod: 'OZON_PVZ', totalOrder: 0, ...past },
      'READY',
    );
    expect(text).not.toContain('Доставка в Ozon ПВЗ');
  });
});
