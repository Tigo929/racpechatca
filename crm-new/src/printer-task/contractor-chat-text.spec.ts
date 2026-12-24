import {
  billRow,
  billText,
  contractorDelivery,
  dealKeyboard,
  dealText,
  dueFromClient,
  parseAmount,
  readyForBill,
  settle,
  withoutPaymentLine,
  type BillOrder,
  type DealState,
} from './contractor-chat-text';

const order = (patch: Partial<BillOrder> = {}): BillOrder => ({
  id: 'o1',
  numberOrder: '20261220-201',
  status: 'SENT',
  deliveryMethod: 'PRODUCTION_MSK',
  deliveryMkadKm: null,
  totalOrder: 2850,
  prepaidAmount: null,
  prepayAsked: null,
  contractorCollect: 1425,
  canvasItems: [
    {
      formatCanvas: '40 × 50 см, синтетика',
      sizeKey: '40x50',
      contractorCostPosition: 1016,
    },
  ],
  ...patch,
});
const deal = (patch: Partial<DealState> = {}): DealState => ({
  test: false,
  text: 'Заказ 1',
  readyAt: null,
  readyBy: null,
  deliveredAt: null,
  deliveredBy: null,
  paidTo: null,
  paidAmount: null,
  paidBy: null,
  ...patch,
});
const now = new Date('2026-12-24T13:05:00Z');
const actions = (o: BillOrder, d: DealState) =>
  dealKeyboard(o, d)
    .inline_keyboard.flat()
    .map((b) => b.callback_data.split(':')[2]);

describe('сумма с клиента', () => {
  it('берём из задания, а записанная предоплата важнее', () => {
    expect(dueFromClient(order())).toBe(1425);
    expect(dueFromClient(order({ prepaidAmount: 1425 }))).toBe(1425);
    expect(dueFromClient(order({ prepaidAmount: 2000 }))).toBe(850);
    expect(dueFromClient(order({ prepaidAmount: 2850 }))).toBe(0);
    expect(dueFromClient(order({ deliveryMethod: 'OZON_PVZ' }))).toBe(0);
  });

  it.each([
    ['1425', 1425],
    ['1 425 ₽', 1425],
    ['взяли 1.425 р', 1425],
    ['0', 0],
    ['1425 из 2850', null],
    ['не помню', null],
  ])('«%s» → %s', (text, value) => {
    expect(parseAmount(text)).toBe(value);
  });
});

describe('кнопки', () => {
  it('новый заказ: готов и доставлен; в пункт выдачи — только готов', () => {
    expect(actions(order(), deal())).toEqual(['ready', 'delivered']);
    expect(actions(order({ deliveryMethod: 'OZON_PVZ' }), deal())).toEqual([
      'ready',
    ]);
  });

  it('доставлен — спрашиваем про деньги, сумма внутри кнопки', () => {
    const d = deal({ readyAt: now, deliveredAt: now });
    expect(actions(order({ status: 'READY' }), d)).toEqual([
      'took-1425',
      'other',
      'owner',
      'none',
      'undeliver',
    ]);
    expect(actions(order({ contractorCollect: 0 }), d)).toEqual(['fix']);
  });

  it('данные кнопки влезают в предел Telegram — 64 байта', () => {
    const id = '1981a2cc-2f75-40eb-8bba-cd66e7804395';
    const keyboard = dealKeyboard(
      order({ id, contractorCollect: 1_000_000, totalOrder: 1_000_000 }),
      deal({ deliveredAt: now }),
    );
    for (const { callback_data } of keyboard.inline_keyboard.flat())
      expect(Buffer.byteLength(callback_data)).toBeLessThanOrEqual(64);
  });

  it('отменён — кнопок нет', () => {
    expect(actions(order({ status: 'CANCELLED' }), deal())).toEqual([]);
  });
});

describe('когда закрывать заказ', () => {
  const delivered = (patch: Partial<DealState>) =>
    deal({ deliveredAt: now, ...patch });

  it('взяли всё — закрываем молча', () => {
    expect(
      settle(order(), delivered({ paidTo: 'CONTRACTOR', paidAmount: 1425 })),
    ).toEqual({ close: true, alert: null });
  });

  it('взяли меньше — не закрываем и говорим, сколько не хватает', () => {
    const res = settle(
      order(),
      delivered({ paidTo: 'CONTRACTOR', paidAmount: 1000 }),
    );
    expect(res.close).toBe(false);
    expect(res.alert).toContain('Не хватает 425 ₽');
  });

  it('перевёл Распечатке — ждём подтверждения владельца', () => {
    expect(
      settle(order(), delivered({ paidTo: 'OWNER', paidAmount: 1425 })).close,
    ).toBe(false);
  });

  it('брать не велели: закрываем, только если оплата записана', () => {
    expect(settle(order({ prepaidAmount: 2850 }), delivered({})).close).toBe(
      true,
    );
    expect(
      settle(order({ contractorCollect: 0 }), delivered({})).alert,
    ).toContain('Проверьте');
  });
});

describe('расчёт с подрядчиком', () => {
  it('холст + доставка − взятое с клиента', () => {
    const row = billRow(
      order(),
      { paidTo: 'CONTRACTOR', paidAmount: 1425, deliveryCost: null },
      700,
    );
    expect(row).toMatchObject({
      cost: 1016,
      delivery: 700,
      taken: 1425,
      owed: 291,
    });
    expect(billText([row], [], false).replace(/\s/g, ' ')).toContain(
      '<b>1220-201</b>: 1 016 + доставка 700 − взяли с клиента 1 425 = <b>291 ₽</b>',
    );
  });

  it('деньги, переведённые Распечатке, из расчёта не вычитаем', () => {
    expect(
      billRow(
        order(),
        { paidTo: 'OWNER', paidAmount: 1425, deliveryCost: null },
        700,
      ).owed,
    ).toBe(1716);
  });

  it('доставка: МКАД, большой холст, самовывоз, своя сумма', () => {
    const big = [
      {
        formatCanvas: '100 × 130 см',
        sizeKey: null,
        contractorCostPosition: 1,
      },
    ];
    expect(contractorDelivery(order({ deliveryMkadKm: 8 }), 700, null)).toBe(
      980,
    );
    expect(contractorDelivery(order({ canvasItems: big }), 700, null)).toBe(
      950,
    );
    expect(
      contractorDelivery(order({ deliveryMethod: 'PICKUP' }), 700, null),
    ).toBe(0);
    expect(contractorDelivery(order(), 700, 1085)).toBe(1085);
  });

  it('в расчёт — только сданное; без ответа про деньги ждём', () => {
    expect(readyForBill(order(), deal({ readyAt: now }))).toBe(false);
    expect(readyForBill(order(), deal({ deliveredAt: now }))).toBeNull();
    expect(
      readyForBill(order(), deal({ deliveredAt: now, paidTo: 'NONE' })),
    ).toBe(true);
    expect(
      readyForBill(
        order({ deliveryMethod: 'OZON_PVZ' }),
        deal({ readyAt: now }),
      ),
    ).toBe(true);
  });

  it('подрядчик взял больше, чем ему положено, — должен он', () => {
    const row = billRow(
      order(),
      { paidTo: 'CONTRACTOR', paidAmount: 2850, deliveryCost: null },
      700,
    );
    expect(billText([row], [], false).replace(/\s/g, ' ')).toContain(
      'подрядчик должен Распечатке 1 134 ₽',
    );
  });
});

describe('текст', () => {
  it('строку об оплате из окна заменяет живая сумма', () => {
    const text =
      'Заказ 1\nАдрес: дом\nОстаток оплаты: 1 425 ₽ — возьмите с клиента на свой счёт';
    expect(withoutPaymentLine(text)).toBe('Заказ 1\nАдрес: дом');
    expect(
      dealText(order(), deal({ text: 'Заказ <1>' })).replace(/\s+/g, ' '),
    ).toBe('Заказ &lt;1&gt; 💰 <b>Взять с клиента: 1 425 ₽</b> — на свой счёт');
  });

  it('проверка говорит, каким стал бы заказ', () => {
    const base = { test: true, readyAt: now };
    expect(dealText(order(), deal(base))).toContain('стал бы «Готов»');
    expect(
      dealText(
        order(),
        deal({
          ...base,
          deliveredAt: now,
          paidTo: 'CONTRACTOR',
          paidAmount: 1425,
        }),
      ),
    ).toContain('стал бы «Оплачен»');
  });
});
