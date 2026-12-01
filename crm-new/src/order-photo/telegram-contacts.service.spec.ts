import {
  contactNames,
  TelegramContactsService,
} from './telegram-contacts.service';

describe('клиенты — в контакты Telegram', () => {
  it('с ником — по нику, телефон не отдаём; новые первыми', async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        id: 'c1',
        name: 'Анна',
        telegram: 'anna_photo',
        phone: '+79990001122',
        orders: [{ numberOrder: '20261130-001' }],
      },
      {
        id: 'c2',
        name: null,
        telegram: null,
        phone: '+79990003344',
        orders: [],
      },
    ]);
    const service = new TelegramContactsService({
      clientContact: { findMany },
    } as never);
    const items = await service.pending(2);
    expect(items[0]).toEqual({
      id: 'c1',
      username: 'anna_photo',
      phone: null,
      firstName: 'Анна',
      lastName: 'Распечатка 20261130-001',
    });
    expect(items[1]).toMatchObject({
      username: null,
      phone: '+79990003344',
      firstName: '+79990003344',
    });
    expect(findMany.mock.calls[0]![0].orderBy[0].firstOrderAt.sort).toBe(
      'desc',
    );
  });

  it('без имени — ник с собакой', () => {
    expect(
      contactNames({
        name: null,
        telegram: 'ivan',
        phone: null,
        lastOrder: null,
      }),
    ).toEqual({ firstName: '@ivan', lastName: 'Распечатка' });
  });
});
