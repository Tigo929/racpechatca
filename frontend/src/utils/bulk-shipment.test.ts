import { bulkShipmentBlocker, deliveryGap, paymentState } from './bulk-shipment';

describe('пачка «Создать отгрузки»', () => {
  const ok = { productCategory: 'PHOTO', status: 'READY', deliveryMethod: 'OZON_PVZ', executorId: 'u1' };

  it('только готовые фотозаказы с доставкой Ozon ПВЗ и исполнителем', () => {
    expect(bulkShipmentBlocker(ok)).toBeNull();
    expect(bulkShipmentBlocker({ ...ok, status: 'IN_PROGRESS' })).not.toBeNull();
    expect(bulkShipmentBlocker({ ...ok, deliveryMethod: 'PICKUP' })).not.toBeNull();
    expect(bulkShipmentBlocker({ ...ok, deliveryMethod: 'YANDEX_PVZ' })).not.toBeNull();
    expect(bulkShipmentBlocker({ ...ok, productCategory: 'CANVAS' })).not.toBeNull();
    expect(bulkShipmentBlocker({ ...ok, executorId: null })).toMatch(/исполнитель/);
  });

  it('оплата: внесено всё, ждём остаток, ничего не отмечено', () => {
    expect(paymentState({ totalOrder: 860, prepaidAmount: 860 }).kind).toBe('paid');
    expect(paymentState({ totalOrder: 860, prepaidAmount: 900 })).toMatchObject({ kind: 'paid', due: 0 });
    expect(paymentState({ totalOrder: 860, prepaidAmount: null, clientPaidAt: '2026-12-25' }).kind).toBe('paid');
    expect(paymentState({ totalOrder: 860, prepaidAmount: 430 })).toMatchObject({ kind: 'rest', due: 430 });
    // Сумма из счёта — не деньги: заказ без отметки не оплачен целиком.
    expect(paymentState({ totalOrder: 860, prepaidAmount: null, prepayAsked: 400 })).toEqual({
      kind: 'unmarked',
      due: 860,
      asked: 400,
    });
  });

  it('называет, чего не хватает для Ozon', () => {
    const full = { pickupPointId: '1', recipientName: 'Имя', recipientPhone: '+79990000000' };
    expect(deliveryGap(full)).toBeNull();
    expect(deliveryGap({ ...full, pickupPointId: null, recipientName: ' ' })).toBe(
      'Не заполнено: пункт выдачи, имя получателя',
    );
  });
});
