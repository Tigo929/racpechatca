import {
  alreadyAskedIdentities,
  clientIdentity,
  clientKeys,
  samePersonOrders,
  skipAlreadyAsked,
} from './client-identity';

/**
 * Опознание клиента между заказами. Отзыв закреплён за человеком, а не за
 * покупкой: один раз спросили — больше не спрашиваем, сколько бы он ни
 * заказывал потом.
 */
describe('кто перед нами — один и тот же клиент', () => {
  it('ник в Telegram узнаётся и ссылкой, и собакой, и в любом регистре', () => {
    const key = 'tg:ivanov';
    expect(
      clientIdentity({
        communicationPlatform: 'TELEGRAM',
        urlCommunication: 'https://t.me/Ivanov',
      }),
    ).toBe(key);
    expect(
      clientIdentity({
        communicationPlatform: 'OZON',
        urlCommunication: 'https://seller.ozon.ru/chat/42',
        clientTelegram: '@ivanov',
      }),
    ).toBe(key);
  });

  it('покупатель с площадки, написавший в Telegram, — тот же человек', () => {
    // Он купил на Ozon, а до этого заказывал с сайта. Ник один.
    const site = clientIdentity({
      communicationPlatform: 'TELEGRAM',
      urlCommunication: 'https://t.me/petrova',
    });
    const ozon = clientIdentity({
      communicationPlatform: 'OZON',
      urlCommunication: 'https://seller.ozon.ru/chat/777',
      clientTelegram: 'petrova',
    });
    expect(ozon).toBe(site);
  });

  it('номер в MAX сводится к одному виду: 8… и +7… — один человек', () => {
    const a = clientIdentity({
      communicationPlatform: 'MAX',
      urlCommunication: 'https://max.ru/89990001122',
    });
    const b = clientIdentity({
      communicationPlatform: 'MAX',
      urlCommunication: 'https://max.ru/+7 999 000-11-22',
    });
    expect(a).toBe('max:79990001122');
    expect(b).toBe(a);
  });

  it('разные диалоги Авито — разные люди (заказ 20261121-159)', () => {
    const a = clientIdentity({
      communicationPlatform: 'AVITO',
      urlCommunication:
        'https://www.avito.ru/profile/messenger/channel/u2i-VzQmkRQFIoY~2~L5Bal87Q',
    });
    const b = clientIdentity({
      communicationPlatform: 'AVITO',
      urlCommunication:
        'https://m.avito.ru/profile/messenger/channel/u2i-AbCdEfGhIjK~2~Zz9yXx?sid=1',
    });
    expect(a).toBe('avito:u2i-vzqmkrqfioy~2~l5bal87q');
    expect(b).toBe('avito:u2i-abcdefghijk~2~zz9yxx');
    expect(a).not.toBe(b);
  });

  it('покупателя Ozon без Telegram опознать нечем — и мы это признаём', () => {
    // Ссылка на чат своя у каждого отправления, идентификатора покупателя
    // площадка не отдаёт. Ключа нет — заказ остаётся сам по себе.
    expect(
      clientIdentity({
        communicationPlatform: 'OZON',
        urlCommunication: 'https://seller.ozon.ru/chat/12345',
      }),
    ).toBeNull();
  });
});

describe('повторная просьба об отзыве', () => {
  const past = [
    {
      communicationPlatform: 'TELEGRAM',
      urlCommunication: 'https://t.me/ivanov',
      clientReviewLeft: true,
      reviewRequestSentAt: null,
    },
    {
      communicationPlatform: 'MAX',
      urlCommunication: 'https://max.ru/89990001122',
      clientReviewLeft: false,
      reviewRequestSentAt: new Date('2026-10-01T10:00:00Z'),
    },
    {
      // Заказ, по которому ничего не было: он никого не закрывает.
      communicationPlatform: 'TELEGRAM',
      urlCommunication: 'https://t.me/novikov',
      clientReviewLeft: false,
      reviewRequestSentAt: null,
    },
  ];

  it('клиент, оставивший отзыв, второй просьбы не получает', () => {
    const asked = alreadyAskedIdentities(past);
    const candidates = [
      {
        id: 'repeat',
        communicationPlatform: 'TELEGRAM',
        urlCommunication: 'https://t.me/ivanov',
      },
      {
        id: 'new',
        communicationPlatform: 'TELEGRAM',
        urlCommunication: 'https://t.me/novikov',
      },
    ];
    expect(skipAlreadyAsked(candidates, asked).map((o) => o.id)).toEqual([
      'new',
    ]);
  });

  it('прочитал и не написал — тоже повод больше не напоминать', () => {
    // Просьба уходила, отзыва нет. Это его право, и напоминать при
    // следующей покупке не нужно.
    const asked = alreadyAskedIdentities(past);
    const again = skipAlreadyAsked(
      [
        {
          id: 'max-repeat',
          communicationPlatform: 'MAX',
          urlCommunication: 'https://max.ru/+79990001122',
        },
      ],
      asked,
    );
    expect(again).toHaveLength(0);
  });

  it('заказ без опознаваемого клиента проходит как раньше', () => {
    // Покупатель Ozon без Telegram: ключа нет, и правило его не трогает —
    // иначе мы молча перестали бы спрашивать отзывы на площадке вообще.
    const asked = alreadyAskedIdentities(past);
    const ozon = [
      {
        id: 'ozon',
        communicationPlatform: 'OZON',
        urlCommunication: 'https://seller.ozon.ru/chat/5',
      },
    ];
    expect(skipAlreadyAsked(ozon, asked)).toHaveLength(1);
  });
});

describe('человек узнаётся по любой примете (29.11.2026)', () => {
  it('писал в Telegram, потом заявка с сайта с тем же телефоном — тот же', () => {
    const tgOrder = {
      id: 'a',
      communicationPlatform: 'TELEGRAM',
      urlCommunication: 'https://t.me/anna_photo',
      note: 'Имя: Анна\nТелефон: 8 (999) 000-11-22',
      clientReviewLeft: true,
    };
    const siteOrder = {
      id: 'b',
      communicationPlatform: 'MAX',
      urlCommunication: 'https://web.max.ru/311297094',
      note: 'Телефон: +7 999 000 11 22',
    };
    const asked = alreadyAskedIdentities([tgOrder, siteOrder]);
    expect(skipAlreadyAsked([siteOrder], asked)).toHaveLength(0);
  });

  it('цепочкой: ник → телефон → пользователь MAX', () => {
    const asked = alreadyAskedIdentities([
      {
        communicationPlatform: 'TELEGRAM',
        urlCommunication: 'https://t.me/petr',
        reviewRequestSentAt: new Date(),
      },
      {
        communicationPlatform: 'TELEGRAM',
        urlCommunication: 'https://t.me/petr',
        recipientPhone: '+79161234567',
      },
      {
        communicationPlatform: 'MAX',
        urlCommunication: 'https://web.max.ru/555123',
        note: 'Телефон: 89161234567',
      },
    ]);
    const next = {
      communicationPlatform: 'MAX',
      urlCommunication: 'https://web.max.ru/555123',
    };
    expect(skipAlreadyAsked([next], asked)).toHaveLength(0);
  });

  it('ссылка web.max.ru/<id> — это не телефон', () => {
    const keys = clientKeys({
      communicationPlatform: 'MAX',
      urlCommunication: 'https://web.max.ru/3112970945',
    });
    expect(keys).toContain('maxid:3112970945');
    expect(keys.some((k) => k.startsWith('phone:'))).toBe(false);
  });

  it('разные люди не склеиваются', () => {
    const asked = alreadyAskedIdentities([
      {
        communicationPlatform: 'TELEGRAM',
        urlCommunication: 'https://t.me/ivan',
        clientReviewLeft: true,
      },
    ]);
    expect(
      skipAlreadyAsked(
        [
          {
            communicationPlatform: 'TELEGRAM',
            urlCommunication: 'https://t.me/maria',
          },
        ],
        asked,
      ),
    ).toHaveLength(1);
  });

  it('прошлые заказы того же клиента находятся, свой — нет', () => {
    const orders = [
      {
        id: 'now',
        communicationPlatform: 'MAX',
        urlCommunication: 'https://web.max.ru/1',
        recipientPhone: '+79990001122',
      },
      {
        id: 'old',
        communicationPlatform: 'TELEGRAM',
        urlCommunication: 'https://t.me/someone',
        note: 'Телефон: 89990001122',
      },
      {
        id: 'other',
        communicationPlatform: 'TELEGRAM',
        urlCommunication: 'https://t.me/stranger',
      },
    ];
    expect(samePersonOrders(orders, 'now').map((o) => o.id)).toEqual(['old']);
  });
});
