import {
  contractorDetails,
  contractorPatch,
  restFromClient,
  type ContractorSourceOrder,
} from './contractor-details';

const order = (
  patch: Partial<ContractorSourceOrder> = {},
): ContractorSourceOrder => ({
  status: 'NEW',
  totalOrder: 3140,
  prepaidAmount: null,
  prepayAsked: null,
  recipientName: null,
  recipientPhone: null,
  recipientAddress: null,
  deliveryWish: null,
  contractorCollect: null,
  note: null,
  urlCommunication: null,
  ...patch,
});

describe('contractorDetails', () => {
  it('берёт имя, телефон и адрес из заявки с сайта', () => {
    const note = [
      '💬 Клиент просит: Ориентация: альбомная',
      'Адрес доставки: Москва, Ладожская 1, кв 2',
      'Имя: Елена',
      'Телефон: +79990000001',
    ].join('\n');
    expect(contractorDetails(order({ note }))).toEqual({
      name: 'Елена',
      phone: '+79990000001',
      address: 'Москва, Ладожская 1, кв 2',
      wish: '',
      collect: 1570,
    });
  });

  it('записанное в заказе важнее заявки', () => {
    const details = contractorDetails(
      order({
        note: 'Адрес доставки: старый\nТелефон: +79990000001',
        recipientAddress: 'новый',
        recipientPhone: '8 999 000-00-02',
        contractorCollect: 0,
      }),
    );
    expect(details).toMatchObject({
      address: 'новый',
      phone: '+79990000002',
      collect: 0,
    });
  });

  it('телефон — из ссылки на чат MAX, но не из номера чата', () => {
    const url = (urlCommunication: string) =>
      contractorDetails(order({ urlCommunication })).phone;
    expect(url('https://max.ru/79990000003')).toBe('+79990000003');
    expect(url('https://web.max.ru/385438518')).toBe('');
  });

  it('взять с клиента — остаток: от записанной предоплаты или 50 %', () => {
    expect(contractorDetails(order({ prepaidAmount: 1000 })).collect).toBe(
      2140,
    );
    expect(contractorDetails(order({ prepaidAmount: 5000 })).collect).toBe(0);
    expect(contractorDetails(order({ status: 'PAID' })).collect).toBe(0);
    // В счёте было 1000 — допы увеличивают остаток, а не предоплату.
    expect(contractorDetails(order({ prepayAsked: 1000 })).collect).toBe(2140);
  });
});

describe('restFromClient', () => {
  it('доставка подорожала после счёта — растёт остаток, а не предоплата', () => {
    // Заказ 361, 28.12.2026: 9 360 стало 10 610, счёт был на 4 680.
    const patch = { prepayAsked: 4680, contractorCollect: 4680 };
    expect(restFromClient(order({ ...patch, totalOrder: 9360 }))).toBe(4680);
    expect(restFromClient(order({ ...patch, totalOrder: 10610 }))).toBe(5930);
  });

  it('оплаченный заказ — брать нечего', () => {
    expect(restFromClient(order({ status: 'PAID' }))).toBe(0);
    expect(restFromClient(order({ prepaidAmount: 5000 }))).toBe(0);
  });
});

describe('contractorPatch', () => {
  it('сохраняет поля, пустое — как «нет»', () => {
    expect(
      contractorPatch({
        name: ' Елена ',
        phone: '8 (999) 000-00-01',
        address: '',
        wish: '22.12',
        collect: 1570,
      }),
    ).toEqual({
      recipientName: 'Елена',
      recipientPhone: '+79990000001',
      recipientAddress: null,
      deliveryWish: '22.12',
      contractorCollect: 1570,
    });
  });

  it('непонятный телефон не затирает записанный', () => {
    expect(contractorPatch({ phone: 'уточню' })).not.toHaveProperty(
      'recipientPhone',
    );
  });
});
