import {
  buildClientMessage,
  prepaymentNeedsAttention,
  type ClientMessageOrder,
} from './client-message';

/**
 * Два сообщения клиенту — одна цепочка.
 *
 * Эти тесты сторожат не формулировки, а три свойства, из-за которых
 * менеджер жаловался: текст должен выглядеть одинаково во всех каналах
 * (никакой разметки, которая доходит звёздочками), подтверждение и
 * готовность должны называть одни и те же деньги, и ни в одном из них
 * не должно быть внутренних реплик CRM.
 */

const order = (patch: Partial<ClientMessageOrder> = {}): ClientMessageOrder =>
  ({
    id: 'order-1',
    createdAt: '2026-09-20T09:00:00.000Z',
    updatedAt: '2026-09-20T09:00:00.000Z',
    numberOrder: '20260920-001',
    sourceOrder: 'AVITO',
    communicationPlatform: 'AVITO',
    urlCommunication: 'https://avito.ru/chat',
    deliveryMethod: 'PICKUP',
    deliveryCost: 0,
    totalOrder: 3000,
    status: 'NEW',
    productCategory: 'PHOTO',
    isUrgent: false,
    prepaidAmount: null,
    items: [
      {
        formatPaper: '10x15',
        typePaper: 'GLOSS',
        quantity: 10,
        price: 300,
        pricePosition: 3000,
      },
    ],
    ...patch,
  }) as ClientMessageOrder;

describe('сообщение клиенту', () => {
  it('не содержит разметки, которая доходит до клиента символами', () => {
    // Звёздочки и подчёркивание юникодной линией под каждым знаком —
    // это и было «криво скопировалось» в Авито, Ozon и на iPhone.
    for (const kind of ['CONFIRMATION', 'READY'] as const) {
      const text = buildClientMessage(
        order({
          deliveryMethod: 'YANDEX_PVZ',
          deliveryCost: 400,
          status: 'READY',
        }),
        kind,
      );
      expect(text).not.toContain('**');
      expect(text).not.toContain('__');
      expect(text).not.toContain(String.fromCharCode(0x0332));
    }
  });

  it('в Telegram номер заказа моноширинный, в остальных каналах — обычный', () => {
    const tg = buildClientMessage(
      order({ communicationPlatform: 'TELEGRAM' }),
      'CONFIRMATION',
    );
    expect(tg).toContain('`20260920-001`');
    const avito = buildClientMessage(order(), 'CONFIRMATION');
    expect(avito).toContain('20260920-001');
    expect(avito).not.toContain('`');
  });

  it('заказ с маркетплейса назван номером площадки', () => {
    const text = buildClientMessage(
      order({ marketplaceOrderNumber: '0123-4567-8901' }),
      'READY',
    );
    expect(text).toContain('0123-4567-8901');
    expect(text).not.toContain('20260920-001');
  });

  it('готовность называет те же деньги, что и подтверждение', () => {
    // Предоплата не записана: остаётся ориентир 50%, названный при
    // оформлении. Готовность обязана повторить его, а не выставить счёт
    // на всю сумму заново.
    const unpaid = order({ status: 'READY', prepaidAmount: null });
    const confirmation = buildClientMessage(unpaid, 'CONFIRMATION');
    const ready = buildClientMessage(unpaid, 'READY');
    const sum = (1500).toLocaleString('ru-RU');
    expect(confirmation).toContain(`предоплата 50%: ${sum}`);
    expect(ready).toContain(`Предоплата: ${sum}`);
    expect(ready).toContain(`Осталось доплатить: ${sum}`);
    expect(ready).not.toContain('3 000 ₽ (до подтверждения');
  });

  it('в сообщении клиенту нет служебных реплик CRM', () => {
    const text = buildClientMessage(
      order({ status: 'READY', prepaidAmount: null }),
      'READY',
    );
    expect(text).not.toContain('CRM');
    expect(text).not.toContain('не отмечена');
    expect(text).not.toContain('перед выдачей');
  });

  it('записанная предоплата считается от реальной суммы', () => {
    const text = buildClientMessage(
      order({ status: 'READY', prepaidAmount: 2000 }),
      'READY',
    );
    expect(text).toContain(`Предоплата: ${(2000).toLocaleString('ru-RU')}`);
    expect(text).toContain(
      `Осталось доплатить: ${(1000).toLocaleString('ru-RU')}`,
    );
  });

  it('переплата называется возвратом, а не доплатой с минусом', () => {
    const text = buildClientMessage(
      order({ status: 'READY', prepaidAmount: 3500 }),
      'READY',
    );
    expect(text).toContain('Переплата к возврату');
    expect(text).not.toContain('−500');
  });

  it('полностью оплаченный заказ не просит денег', () => {
    // 05.12.2026, заказ 20261205-035: внесли всю сумму сразу, а «Готово»
    // всё равно присылало реквизиты и «остаток можно внести».
    for (const kind of ['CONFIRMATION', 'READY'] as const) {
      const text = buildClientMessage(
        order({ status: 'READY', prepaidAmount: 3000 }),
        kind,
      );
      expect(text).toContain('Заказ оплачен полностью');
      expect(text).not.toContain('Реквизиты');
      expect(text).not.toContain('Остаток');
      expect(text).not.toContain('чек');
      expect(text).not.toContain('к оплате');
      expect(text).not.toContain('Предоплата');
      expect(text).not.toMatch(/\n\n\n/);
    }
  });

  it('оплаченная доставка Ozon просит только пункт, без чека', () => {
    const text = buildClientMessage(
      order({
        status: 'READY',
        prepaidAmount: 3000,
        deliveryMethod: 'OZON_PVZ',
      }),
      'READY',
    );
    expect(text).toContain('📦 Важно: сообщите удобный Ozon ПВЗ');
    expect(text).not.toContain('после оплаты');
  });

  it('статус «Оплачен» — тоже без реквизитов', () => {
    const text = buildClientMessage(
      order({ status: 'PAID', prepaidAmount: null }),
      'READY',
    );
    expect(text).toContain('Заказ оплачен полностью');
    expect(text).not.toContain('Реквизиты');
  });

  it('пока есть остаток — реквизиты на месте', () => {
    const text = buildClientMessage(
      order({ status: 'READY', prepaidAmount: 1500 }),
      'READY',
    );
    expect(text).toContain('Реквизиты для перевода');
    expect(text).toContain('Остаток можно внести');
  });

  it('состав, суммы и реквизиты одинаковы в обоих сообщениях', () => {
    const paid = order({
      status: 'READY',
      prepaidAmount: 1500,
      deliveryCost: 0,
    });
    const confirmation = buildClientMessage(paid, 'CONFIRMATION').split('\n');
    const ready = buildClientMessage(paid, 'READY').split('\n');
    const composition = (lines: string[]) =>
      lines.filter((l) => l.startsWith('•'));
    expect(composition(ready)).toEqual(composition(confirmation));
    const totals = (lines: string[]) =>
      lines.filter((l) => l.startsWith('💰') || l.startsWith('📦 Итого'));
    expect(totals(ready)).toEqual(totals(confirmation));
    const requisites = (lines: string[]) =>
      lines.slice(lines.findIndex((l) => l.startsWith('📲')));
    expect(requisites(ready)[1]).toEqual(requisites(confirmation)[1]);
  });

  it('срок изготовления обещаем только в подтверждении', () => {
    const o = order({ status: 'READY', prepaidAmount: 1500 });
    expect(buildClientMessage(o, 'CONFIRMATION')).toContain(
      'Срок изготовления',
    );
    expect(buildClientMessage(o, 'READY')).not.toContain('Срок изготовления');
  });

  it('скидка названа отдельной строкой — иначе итог не сходится', () => {
    const text = buildClientMessage(
      order({ discountAmount: 500, totalOrder: 2500 }),
      'CONFIRMATION',
    );
    expect(text).toContain(`Скидка: −${(500).toLocaleString('ru-RU')}`);
  });

  it('напоминание о ПВЗ есть только у доставки в пункт выдачи', () => {
    const pvz = buildClientMessage(
      order({ deliveryMethod: 'YANDEX_PVZ', deliveryCost: 400 }),
      'READY',
    );
    expect(pvz).toContain('Яндекс ПВЗ и номер телефона');
    expect(buildClientMessage(order(), 'READY')).not.toContain(
      'номер телефона',
    );
  });

  describe('пункт Ozon (правила владельца 30.11.2026)', () => {
    const site = {
      deliveryMethod: 'OZON_PVZ',
      deliveryCost: 300,
      pickupPointId: '1011000000123',
      pickupPointNumber: '56-27',
      note: 'Имя: Анна\nТелефон: +7 999 000-11-22',
    };

    it('с сайта пункт и телефон уже известны — в подтверждении не спрашиваем', () => {
      const text = buildClientMessage(order(site), 'CONFIRMATION');
      expect(text).not.toContain('сообщите');
      expect(text).not.toContain('приложении Ozon');
    });

    it('в счёте на остаток не спрашиваем, а говорим, где следить', () => {
      const text = buildClientMessage(order(site), 'READY');
      expect(text).not.toContain('сообщите');
      expect(text).toContain('отслеживать в приложении Ozon');
      expect(text).toContain('выдадут по коду из этого приложения');
    });

    it('ручная заявка без пункта — в подтверждении спрашиваем', () => {
      const text = buildClientMessage(
        order({ deliveryMethod: 'OZON_PVZ', deliveryCost: 300 }),
        'CONFIRMATION',
      );
      expect(text).toContain('сообщите удобный Ozon ПВЗ и номер телефона');
    });

    it('ручная заявка, пункт уже вписан — в счёте не спрашиваем', () => {
      const text = buildClientMessage(
        order({
          deliveryMethod: 'OZON_PVZ',
          deliveryCost: 300,
          pickupPointNumber: '56-27',
          recipientPhone: '+79990001122',
        }),
        'READY',
      );
      expect(text).not.toContain('сообщите');
      expect(text).toContain('отслеживать в приложении Ozon');
    });
  });

  it('размер футболки назван буквой и номером на бирке', () => {
    // На изделии стоит «54», в карточке маркетплейса тоже «54», а в нашей
    // базе размер хранится как XXL. Клиент должен увидеть обе записи
    // сразу — иначе он сверяет размер с биркой и не находит совпадения.
    const tshirt = order({
      productCategory: 'TSHIRT',
      items: [],
      tshirtItems: [
        { color: 'Чёрный', size: 'XXL', quantity: 1, pricePosition: 1800 },
      ],
      totalOrder: 1800,
    });

    for (const kind of ['CONFIRMATION', 'READY'] as const) {
      const text = buildClientMessage(tshirt, kind);
      expect(text).toContain('р-р XXL(54)');
    }
  });

  it('предупреждение о предоплате — задача карточки, а не текста', () => {
    expect(prepaymentNeedsAttention(order({ status: 'READY' }))).toBe(true);
    expect(
      prepaymentNeedsAttention(order({ status: 'READY', prepaidAmount: 1500 })),
    ).toBe(false);
    // Оплаченный заказ проверять нечего.
    expect(prepaymentNeedsAttention(order({ status: 'PAID' }))).toBe(false);
  });
});

describe('номер заказа Ozon вместо номера CRM (04.12.2026)', () => {
  const ozon = {
    deliveryMethod: 'OZON_PVZ',
    deliveryCost: 300,
    pickupPointId: '1011000000123',
    note: 'Телефон: +7 999 000-11-22',
  };

  it('посылка оформлена — называем её номер, номера CRM в тексте нет', () => {
    const text = buildClientMessage(
      order({
        ...ozon,
        ozonShipment: {
          postingNumber: 'EBPPY3PY6Y44-P7BP',
          status: 'IN_TRANSIT',
        },
      }),
      'READY',
    );
    expect(text).toContain('📌 Номер заказа Ozon: EBPPY3PY6Y44-P7BP');
    expect(text).not.toContain('20260920-001');
    // Номер — для справки; выдают посылку по коду из приложения.
    expect(text).toContain('выдадут по коду из этого приложения');
  });

  it('в Telegram номер Ozon моноширинный, как номер CRM', () => {
    const text = buildClientMessage(
      order({
        ...ozon,
        communicationPlatform: 'TELEGRAM',
        ozonShipment: { postingNumber: 'EBPPY3PY6Y44-P7BP', status: 'CREATED' },
      }),
      'CONFIRMATION',
    );
    expect(text).toContain('📌 Номер заказа Ozon: `EBPPY3PY6Y44-P7BP`');
  });

  it('посылки ещё нет или она отменена — номер CRM, как раньше', () => {
    expect(buildClientMessage(order(ozon), 'READY')).toContain(
      '📌 Номер заказа: 20260920-001',
    );
    expect(
      buildClientMessage(
        order({
          ...ozon,
          ozonShipment: { postingNumber: 'X-1', status: 'CANCELLED' },
        }),
        'READY',
      ),
    ).toContain('📌 Номер заказа: 20260920-001');
  });

  it('самовывоз и Яндекс — номер CRM, даже если посылка где-то записана', () => {
    const text = buildClientMessage(
      order({ ozonShipment: { postingNumber: 'X-1', status: 'CREATED' } }),
      'READY',
    );
    expect(text).toContain('📌 Номер заказа: 20260920-001');
  });
});

describe('остаток берёт подрядчик по холстам', () => {
  const canvas = (patch: Partial<ClientMessageOrder> = {}) =>
    order({
      productCategory: 'CANVAS',
      deliveryMethod: 'PRODUCTION_MSK',
      contractorCollect: 1570,
      ...patch,
    });

  it('в сообщении о готовности нет просьбы перевести деньги нам', () => {
    const text = buildClientMessage(canvas(), 'READY');
    expect(text).toMatch(/При получении оплатить: 1\s570/);
    expect(text).not.toContain('Реквизиты');
    expect(text).not.toContain('доплатите');
  });

  it('доставка холста: в подтверждении сразу названа сумма при получении', () => {
    const text = buildClientMessage(
      canvas({ contractorCollect: null }),
      'CONFIRMATION',
    );
    expect(text).toMatch(/предоплата 50%: 1\s500/);
    expect(text).toMatch(/При получении оплатить: 1\s500/);
    expect(text).not.toContain('фото доставки');
    // Предоплату клиент по-прежнему переводит нам.
    expect(text).toContain('Реквизиты');
  });

  it('холст готов, задание подрядчику не отправляли — сумма та же', () => {
    const text = buildClientMessage(
      canvas({ contractorCollect: null, prepaidAmount: 1200 }),
      'READY',
    );
    expect(text).toMatch(/Предоплата: 1\s200/);
    expect(text).toMatch(/При получении оплатить: 1\s800/);
    expect(text).not.toContain('Реквизиты');
    expect(text).not.toContain('доплатите');
  });

  it('пункт Ozon, самовывоз и другие товары — прежние слова', () => {
    const text = (patch: Partial<ClientMessageOrder>) =>
      buildClientMessage(
        canvas({ contractorCollect: null, ...patch }),
        'CONFIRMATION',
      );
    expect(text({ deliveryMethod: 'OZON_PVZ' })).toContain('фото доставки');
    expect(text({ deliveryMethod: 'PICKUP' })).toContain(
      'При получении — остаток',
    );
    expect(
      text({ productCategory: 'PHOTO', deliveryMethod: 'OZON_PVZ' }),
    ).toContain('фото доставки');
  });

  it('оплаченный заказ не меняется', () => {
    expect(
      buildClientMessage(canvas({ prepaidAmount: 3000 }), 'READY'),
    ).toContain('Заказ оплачен полностью');
  });

  it('подрядчик ничего не берёт — просим доплатить нам, как раньше', () => {
    expect(
      buildClientMessage(canvas({ contractorCollect: 0 }), 'READY'),
    ).toContain('Реквизиты');
  });
});

describe('сумма счёта не растёт от допов', () => {
  // Пример владельца: заказ 1000, в счёте 500, добавили допы — стало 1500.
  const grown = (patch: Partial<ClientMessageOrder> = {}) =>
    order({
      status: 'NEW',
      totalOrder: 1500,
      prepaidAmount: null,
      prepayAsked: 500,
      prepayAskedAt: new Date('2026-12-19T10:00:00Z'),
      ...patch,
    });

  it('готовность: внесено 500, осталось 1000', () => {
    const text = buildClientMessage(grown({ status: 'READY' }), 'READY');
    expect(text).toMatch(/Предоплата: 500/);
    expect(text).toMatch(/Осталось доплатить: 1\s000/);
    expect(text).not.toContain('750');
  });

  it('повторное подтверждение называет прежнюю предоплату, без «50%»', () => {
    const text = buildClientMessage(grown(), 'CONFIRMATION');
    expect(text).toMatch(/Предоплата: 500/);
    expect(text).not.toContain('50%');
  });

  it('счёт ещё не уходил — в подтверждении половина нынешней суммы', () => {
    for (const patch of [{ prepayAskedAt: null }, { status: 'LEAD' }])
      expect(buildClientMessage(grown(patch), 'CONFIRMATION')).toMatch(
        /предоплата 50%: 750/,
      );
  });

  it('записанная сумма важнее суммы счёта', () => {
    expect(buildClientMessage(grown({ prepaidAmount: 700 }), 'READY')).toMatch(
      /Осталось доплатить: 800/,
    );
  });

  it('заказ стал дешевле счёта — не пишем «оплачен» и «к возврату»', () => {
    const text = buildClientMessage(grown({ totalOrder: 400 }), 'READY');
    expect(text).toMatch(/Осталось доплатить: 200/);
    expect(text).not.toContain('возврату');
  });
});
