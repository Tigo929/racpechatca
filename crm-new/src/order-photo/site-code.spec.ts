import { attributionPatch, isSiteCode, parseSiteCode } from './site-code';
import { MessengerIntentService } from './messenger-intent.service';

describe('parseSiteCode', () => {
  it('accepts the bare code, lower case and Cyrillic look-alikes', () => {
    expect(parseSiteCode('K7M2H')).toBe('K7M2H');
    expect(parseSiteCode('к7м2н')).toBe('K7M2H');
    expect(parseSiteCode('Код: к7М2Н')).toBe('K7M2H');
  });
  it('finds the code at the end of the client message', () => {
    expect(
      parseSiteCode(
        'Здравствуйте! Хочу заказать печать фото 10х15. Код: 4XT9C',
      ),
    ).toBe('4XT9C');
  });
  it('rejects text without a code', () => {
    expect(parseSiteCode('Здравствуйте, сколько стоит?')).toBeNull();
    expect(parseSiteCode('')).toBeNull();
    expect(isSiteCode('K7M2O')).toBe(false);
  });
});

describe('attributionPatch', () => {
  it('fills only empty fields', () => {
    expect(
      attributionPatch(
        { yclid: 'old', utmSource: null, utmTerm: '  ' },
        { yclid: 'new', utmSource: 'yandex', utmTerm: 'печать фото' },
      ),
    ).toEqual({ utmSource: 'yandex', utmTerm: 'печать фото' });
  });
});

describe('MessengerIntentService.linkToOrder', () => {
  const order = {
    id: 'o1',
    numberOrder: '20261130-001',
    yclid: null,
    utmSource: null,
  };
  const intent = {
    code: 'K7M2H',
    channel: 'telegram',
    createdAt: new Date(),
    orderId: null,
    linkedAt: null,
    yclid: '123',
    utmSource: 'yandex',
  };
  const make = (i: Record<string, unknown> = intent) => {
    const update = jest.fn().mockResolvedValue({ id: 'o1' });
    const prisma = {
      orderPhoto: { findUnique: jest.fn().mockResolvedValue(order), update },
      messengerIntent: {
        findUnique: jest.fn().mockResolvedValue(i),
        update: jest.fn().mockResolvedValue({}),
      },
      $transaction: (ops: Promise<unknown>[]) => Promise.all(ops),
    };
    return { svc: new MessengerIntentService(prisma as never), update };
  };

  it('copies attribution into the order', async () => {
    const { svc, update } = make();
    await svc.linkToOrder('o1', 'Код: к7м2н');
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { yclid: '123', utmSource: 'yandex' } }),
    );
  });
  it('refuses a code already used by another order', async () => {
    const { svc } = make({ ...intent, orderId: 'other' });
    await expect(svc.linkToOrder('o1', 'K7M2H')).rejects.toThrow(
      /другому заказу/,
    );
  });
  it('explains when no code is in the text', async () => {
    const { svc } = make();
    await expect(svc.linkToOrder('o1', 'привет')).rejects.toThrow(
      /Код не найден/,
    );
  });
});
