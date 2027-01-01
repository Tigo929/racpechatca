import {
  deliveryDays,
  deliveryOption,
  deliveryStatuses,
  pickupPoint,
  placedLead,
  pointTimeZone,
  workingHours,
} from './yandex-checkout';

describe('пункты Ozon для Яндекса', () => {
  it.each([
    ['Москва, Сиреневый бульвар, 4/1', 3],
    ['Калининградская Область, Калининград, улица Мира, 1', 2],
    ['обл. Самарская, Тольятти, улица Мира, 1', 4],
    ['Башкортостан Республика, Уфа, улица Ленина, 1', 5],
    ['Омская Область, Омск, улица Мира, 1', 6],
    ['Томская Область, Томск, улица Мира, 1', 7],
    ['Саха /Якутия/, Якутск, улица Мира, 1', 9],
    ['Сахалинская Область, Южно-Сахалинск, улица Мира, 1', 11],
    ['680000, Хабаровский Край, Хабаровск, улица Мира, 1', 10],
  ])('часовой пояс: %s', (address, zone) => {
    expect(pointTimeZone(address)).toBe(zone);
  });

  it('чем дальше регион, тем позже срок', () => {
    expect(deliveryDays('Москва, улица Мира, 1')).toEqual([3, 7]);
    expect(deliveryDays('обл. Московская, Химки, улица Мира, 1')).toEqual([
      3, 7,
    ]);
    expect(deliveryDays('Воронежская Область, Воронеж')[0]).toBe(4);
    expect(deliveryDays('Челябинская Область, Челябинск')[0]).toBe(6);
    expect(deliveryDays('Приморский Край, Владивосток')[0]).toBe(10);
  });

  it('часы работы: перерыв внутри дня и круглосуточно', () => {
    expect(workingHours('ежедневно 09:00–21:00')?.sun).toBe('09:00-21:00');
    expect(workingHours('сегодня 10:00–13:00, 14:00–18:00')?.mon).toBe(
      '10:00-18:00',
    );
    expect(workingHours('ежедневно 00:00–24:00')?.mon).toBe('00:00-23:59');
    expect(workingHours(null)).toBeNull();
  });

  it('оплаты в пункте нет, пункт без часов работы не показываем', () => {
    const row = {
      id: 5627,
      number: '56-27',
      address: 'Москва, улица Мира, 1',
      lat: 55.7,
      lng: 37.6,
      schedule: 'ежедневно 09:00–21:00',
    };
    expect(pickupPoint(row)).toMatchObject({
      id: '5627',
      name: 'Пункт Ozon 56-27',
      is_cash_available: false,
      is_card_available: false,
      coordinates: { lat: 55.7, lon: 37.6 },
      display_service_type: 'ozon',
    });
    expect(pickupPoint({ ...row, schedule: null })).toBeNull();
  });

  it('даты доставки — московские, даже ночью', () => {
    const option = deliveryOption(
      { id: 1, address: 'Москва, улица Мира, 1' },
      300,
      new Date('2027-01-02T22:30:00Z'),
    );
    expect(option).toMatchObject({
      cost: 300,
      delivery_date_interval: {
        start_interval: { date: '2027-01-06' },
        end_interval: { date: '2027-01-10' },
        time_zone: 3,
      },
    });
  });
});

describe('заказ из Яндекса', () => {
  const lead = {
    name: 'Анна',
    phone: '+79990000000',
    comment: 'Заказ из Яндекса:\n1. «Кот», чёрная, M, на груди, 1 шт',
  };

  it('сверху видно, откуда заказ и оплачен ли он', () => {
    const online = placedLead('s-1', lead, {
      orderNumber: 12,
      paymentMethod: 'online',
      onlinePaymentMethod: 'sbp',
    });
    expect(online.leadId).toBe('yandex-s-1');
    expect(online.comment).toMatch(
      /^Заказ № 12 с кнопки «Купить» в Яндексе, оплачен онлайн через СБП\.\nЗаказ из/,
    );
    const later = placedLead('s-1', lead, {
      orderNumber: 13,
      paymentMethod: 'on_delivery',
    });
    expect(later.comment).toContain('оплата при получении');
  });

  it('ход доставки идёт по порядку и всегда начинается с «new»', () => {
    const at = (day: number) => new Date(Date.UTC(2027, 0, day));
    const statuses = deliveryStatuses({
      createdAt: at(3),
      startedAt: at(4),
      cancelledAt: null,
      shipment: { shippedAt: at(5), arrivedAt: at(8), deliveredAt: null },
    });
    expect(statuses.map(({ status }) => status)).toEqual([
      'new',
      'processing',
      'in_progress',
      'arrived_to_pickup_point',
    ]);
    expect(statuses[0]?.timestamp).toBe(at(3).getTime() / 1000);
  });
});
