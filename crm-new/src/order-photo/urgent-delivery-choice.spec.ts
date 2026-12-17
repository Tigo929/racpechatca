import {
  noteWithChoice,
  parseDeliveryChoice,
  URGENT_RECEIVE_UNKNOWN,
  urgentDeliveryUnknown,
} from './urgent-delivery-choice';

describe('выбор получения срочного заказа', () => {
  it.each([
    ['1', 1],
    ['1️⃣', 1],
    ['Да, 1', 1],
    ['Самовывоз', 1],
    ['Вариант 2.', 2],
    ['3, спасибо!', 3],
  ])('«%s» — вариант %d', (text, choice) => {
    expect(parseDeliveryChoice(text)).toBe(choice);
  });

  it.each([
    '',
    'да',
    '4',
    '12',
    '1 или 2?',
    '1 фото лишнее',
    '1 и 2',
    'нет, 1',
  ])('«%s» — не выбор, читает человек', (text) => {
    expect(parseDeliveryChoice(text)).toBeNull();
  });

  it('спрашиваем, только пока способ никто не выбрал', () => {
    const order = {
      isUrgent: true,
      deliveryMethod: 'PICKUP',
      note: `Имя: Анна\n${URGENT_RECEIVE_UNKNOWN}`,
    };
    expect(urgentDeliveryUnknown(order)).toBe(true);
    expect(urgentDeliveryUnknown({ ...order, isUrgent: false })).toBe(false);
    expect(
      urgentDeliveryUnknown({ ...order, deliveryMethod: 'OZON_PVZ' }),
    ).toBe(false);
    expect(
      urgentDeliveryUnknown({ ...order, note: noteWithChoice(order.note, 1) }),
    ).toBe(false);
  });
});
