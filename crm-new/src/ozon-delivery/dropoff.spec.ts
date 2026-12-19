import { dropoffFor, methodFor, type ShipmentMethod } from './dropoff';

const method = (
  id: number,
  point: number,
  status = 'active',
): ShipmentMethod => ({
  shipment_method_id: id,
  status,
  type: { dropoff: { dropoff_point_id: point } },
});

const photo = dropoffFor('PHOTO');
const tshirt = dropoffFor('TSHIRT');

describe('куда сдаём посылку Ozon', () => {
  it('футболки — Верхняя Первомайская, остальное — Сиреневый', () => {
    expect(tshirt.address).toBe('Верхняя Первомайская улица, 47');
    expect(photo.address).toBe('Сиреневый бульвар, 4/1');
    expect(dropoffFor('CANVAS')).toEqual(photo);
    expect(dropoffFor(null)).toEqual(photo);
  });

  it('выбранный в карточке пункт важнее обычного — для любого товара', () => {
    expect(dropoffFor('TSHIRT', 'SIRENEVY')).toEqual(photo);
    expect(dropoffFor('PHOTO', 'PERVOMAYSKAYA')).toEqual(tshirt);
    expect(dropoffFor('PHOTO', null)).toEqual(photo);
    // Неизвестный код не должен увести посылку в никуда.
    expect(dropoffFor('TSHIRT', 'НЕТ')).toEqual(tshirt);
  });

  it('метод берётся по пункту, а не первый в списке', () => {
    const methods = [method(2, tshirt.pointId), method(1, photo.pointId)];
    expect(methodFor(methods, photo)).toBe(1);
    expect(methodFor(methods, tshirt)).toBe(2);
  });

  it('нет метода или он отключён — чужой пункт не подставляем', () => {
    expect(methodFor([method(1, photo.pointId)], tshirt)).toBeNull();
    expect(methodFor([method(2, tshirt.pointId, 'closed')], tshirt)).toBeNull();
    expect(methodFor(undefined, photo)).toBeNull();
  });
});
