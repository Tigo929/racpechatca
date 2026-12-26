import {
  ArrivalNoticeService,
  buildArrivalNoticeText,
} from './arrival-notice.service';

function build(rows: Record<string, unknown>[]) {
  const findMany = jest.fn().mockResolvedValue(rows);
  const update = jest
    .fn()
    .mockResolvedValue({ order: { numberOrder: '20261130-001' } });
  const sendToOwner = jest.fn().mockResolvedValue(true);
  const service = new ArrivalNoticeService(
    { ozonShipment: { findMany, update } } as never,
    { sendToOwner } as never,
  );
  return { service, findMany, update, sendToOwner };
}

const row = (order: Record<string, unknown>) => ({
  orderId: 'o1',
  order: {
    numberOrder: '20261130-001',
    clientTelegram: null,
    communicationPlatform: 'TELEGRAM',
    urlCommunication: 'https://t.me/anna_photo',
    pickupPointAddress: 'Ростов-на-Дону, ул. Ленина, 1',
    pickupPointSchedule: 'Ежедневно 9:00–21:00',
    recipientPhone: '+79990001122',
    ...order,
  },
});

describe('«заказ прибыл в пункт Ozon» — клиенту в Telegram', () => {
  it('посылка в пункте — в очереди ник и текст с адресом', async () => {
    const { service, findMany } = build([row({})]);
    const items = await service.pending(1);
    expect(items).toHaveLength(1);
    expect(items[0]!.username).toBe('anna_photo');
    expect(items[0]!.text).toContain('прибыл в пункт выдачи Ozon');
    expect(items[0]!.text).toContain('ул. Ленина, 1');
    const where = findMany.mock.calls[0]![0].where;
    expect(where.status).toBe('AT_PICKUP_POINT');
    expect(where.arrivedAt.gte).toBeInstanceOf(Date);
  });

  it('из записи не выходит ника — помечаем и говорим владельцу', async () => {
    const { service, update, sendToOwner } = build([
      row({ urlCommunication: 'не ник', communicationPlatform: 'TELEGRAM' }),
    ]);
    expect(await service.pending(1)).toEqual([]);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ arrivalNoticeStatus: 'not_found' }),
      }),
    );
    expect(sendToOwner).toHaveBeenCalled();
  });

  it('удача — без сообщения владельцу; flood — тоже, повторим сами', async () => {
    const { service, sendToOwner } = build([]);
    await service.mark('o1', 'sent');
    await service.mark('o1', 'flood');
    expect(sendToOwner).not.toHaveBeenCalled();
  });

  it('есть номер заказа Ozon — называем его, а не номер CRM', () => {
    const text = buildArrivalNoticeText({
      numberOrder: '20261130-001',
      postingNumber: '3939YE8E0PP9-P97B',
    });
    expect(text).toContain('Номер заказа Ozon: `3939YE8E0PP9-P97B`');
    expect(text).not.toContain('20261130-001');
  });

  it('получение — по коду из приложения, а не по номеру заказа или телефона', () => {
    // В пункте Ozon по номеру не выдают: клиентам отказывали (20.12.2026).
    const text = buildArrivalNoticeText({
      numberOrder: '20261130-001',
      postingNumber: '3939YE8E0PP9-P97B',
      recipientPhone: '89990001122',
    });
    expect(text).toContain('покажите код из приложения Ozon');
    expect(text).toMatch(
      /по номеру телефона \+7.*999.*000.*11.*22, на который/,
    );
    expect(text).toContain('пункт посылку не выдаст');
    expect(text).not.toContain('назовите');
  });

  it('телефона нет — текст без пустого места', () => {
    const text = buildArrivalNoticeText({ numberOrder: '20261130-001' });
    expect(text).toContain('по номеру телефона, на который');
  });

  it('без адреса текст всё равно понятный', () => {
    const text = buildArrivalNoticeText({ numberOrder: '20261130-001' });
    expect(text).toContain('можно забирать');
    expect(text).not.toContain('📍');
  });
});
