import { actualBalanceDue } from './prepayment';
import {
  askedByMessage,
  askedByStatus,
  computePrepayment,
  DEFAULT_PREPAY_RATE,
} from './prepayment';

describe('computePrepayment — предоплата и остаток', () => {
  it('без записанной предоплаты — ориентир 50%, округление вверх', () => {
    const r = computePrepayment(1500, null);
    expect(r).toEqual({ prepaid: 750, balanceDue: 750, recorded: false });
  });

  it('нечётная сумма: предоплата округляется вверх, остаток — меньшая половина', () => {
    // 1501 → предоплата 751, остаток 750. Итог всегда сходится к сумме.
    const r = computePrepayment(1501, undefined);
    expect(r.prepaid).toBe(751);
    expect(r.balanceDue).toBe(750);
    expect(r.prepaid + r.balanceDue).toBe(1501);
    expect(r.recorded).toBe(false);
  });

  it('undefined и null трактуются одинаково — предоплата не записана', () => {
    expect(computePrepayment(2000, undefined)).toEqual(
      computePrepayment(2000, null),
    );
  });

  it('записана реальная предоплата — остаток считается от неё, а не от 50%', () => {
    // Клиент внёс 1500. Потом в заказ добавили позицию, сумма стала 4000.
    // Остаток = 4000 − 1500 = 2500, а НЕ 50% от 4000 (это была старая ошибка).
    const r = computePrepayment(4000, 1500);
    expect(r).toEqual({ prepaid: 1500, balanceDue: 2500, recorded: true });
  });

  it('предоплата покрыла заказ ровно — остаток ноль', () => {
    const r = computePrepayment(3000, 3000);
    expect(r.balanceDue).toBe(0);
    expect(r.recorded).toBe(true);
  });

  it('переплата: убрали позицию после предоплаты — остаток отрицательный (к возврату)', () => {
    // Внёс 2000, потом сумму уменьшили до 1200 → возврат 800.
    const r = computePrepayment(1200, 2000);
    expect(r.balanceDue).toBe(-800);
    expect(r.prepaid).toBe(2000);
    expect(r.recorded).toBe(true);
  });

  it('предоплата = 0 записана явно — это не то же самое, что «не записана»', () => {
    const r = computePrepayment(1500, 0);
    expect(r).toEqual({ prepaid: 0, balanceDue: 1500, recorded: true });
  });

  it('дробные и отрицательные входные значения приводятся к целым и не ломают расчёт', () => {
    expect(computePrepayment(1500.4, 500.6)).toEqual({
      prepaid: 501,
      balanceDue: 999,
      recorded: true,
    });
    // Отрицательная сумма заказа быть не должна, но расчёт не должен уходить в минус.
    expect(computePrepayment(-100, null).prepaid).toBe(0);
    // Отрицательная «внесённая» сумма приводится к 0.
    expect(computePrepayment(1000, -50)).toEqual({
      prepaid: 0,
      balanceDue: 1000,
      recorded: true,
    });
  });

  it('доля предоплаты по умолчанию — половина', () => {
    expect(DEFAULT_PREPAY_RATE).toBe(0.5);
  });
});

describe('actual amount due on a client sticker', () => {
  it('never treats an estimated deposit as received money', () => {
    expect(actualBalanceDue(1000, null, 'READY')).toBe(1000);
    expect(actualBalanceDue(1000, 300, 'READY')).toBe(700);
    expect(actualBalanceDue(1000, 1200, 'READY')).toBe(-200);
    expect(actualBalanceDue(1000, null, 'PAID')).toBe(0);
  });
});

describe('предоплата из счёта', () => {
  const NOW = new Date('2026-12-19T12:00:00Z');
  const SENT_AT = new Date('2026-12-18T12:00:00Z');

  it('допы меняют только остаток', () => {
    expect(computePrepayment(1500, null, 500)).toEqual({
      prepaid: 500,
      balanceDue: 1000,
      recorded: false,
    });
    expect(computePrepayment(1500, 700, 500).prepaid).toBe(700);
    expect(computePrepayment(400, null, 500).prepaid).toBe(200);
  });

  it('первый счёт запоминает половину суммы, повторный её не меняет', () => {
    const order = { status: 'NEW', totalOrder: 1000, prepaidAmount: null };
    const first = askedByMessage(order, NOW);
    expect(first).toEqual({ prepayAsked: 500, prepayAskedAt: NOW });
    expect(
      askedByMessage({ ...order, ...first, totalOrder: 1500 }, NOW),
    ).toBeNull();
  });

  it('в «Обратился» сумма обновляется, пока счёт не ушёл клиенту', () => {
    const lead = {
      status: 'LEAD',
      totalOrder: 1500,
      prepaidAmount: null,
      prepayAsked: 500,
      prepayAskedAt: SENT_AT,
    };
    expect(askedByMessage(lead, NOW)?.prepayAsked).toBe(750);
    expect(askedByMessage({ ...lead, invoiceSentAt: SENT_AT }, NOW)).toBeNull();
  });

  it('статус «Новый» запоминает сумму, если счёта ещё не было', () => {
    const lead = { status: 'LEAD', totalOrder: 1000, prepaidAmount: null };
    expect(askedByStatus(lead, 'NEW')).toEqual({ prepayAsked: 500 });
    expect(
      askedByStatus({ ...lead, totalOrder: 1500, prepayAsked: 500 }, 'SENT'),
    ).toBeNull();
    expect(askedByStatus(lead, 'CANCELLED')).toBeNull();
  });

  it('первый счёт из CRM уточняет сумму, запомненную по статусу', () => {
    expect(
      askedByMessage(
        {
          status: 'NEW',
          totalOrder: 1500,
          prepaidAmount: null,
          prepayAsked: 500,
          prepayAskedAt: null,
        },
        NOW,
      )?.prepayAsked,
    ).toBe(750);
  });

  it('записанная оплата, пустая сумма и площадка — запоминать нечего', () => {
    for (const patch of [
      { prepaidAmount: 0 },
      { totalOrder: 0 },
      { isMarketplacePrint: true },
    ]) {
      const order = {
        status: 'NEW',
        totalOrder: 1000,
        prepaidAmount: null,
        ...patch,
      };
      expect(askedByMessage(order, NOW)).toBeNull();
      expect(askedByStatus(order, 'SENT')).toBeNull();
    }
  });
});
