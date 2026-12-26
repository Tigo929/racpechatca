import { describe, expect, it } from 'vitest';
import { dispatchNotice } from './ozon-assembly';

const ozon = { marketplacePostingNumber: '1-1' };

describe('что сказать после «Отправить исполнителю»', () => {
  it('обычный заказ — без слов про Ozon', () => {
    expect(dispatchNotice({}).text).toBe('Задание отправлено исполнителю');
  });

  it('собрано — «Ожидает отгрузки»', () => {
    const notice = dispatchNotice({ ...ozon, marketplaceTracking: { stage: 'TO_SHIP', status: 'awaiting_deliver' } });
    expect(notice.ok).toBe(true);
    expect(notice.text).toContain('«Ожидает отгрузки»');
  });

  it('Ozon отказал — ошибка с причиной', () => {
    const notice = dispatchNotice({ ...ozon, marketplaceShipError: 'Нет остатка' });
    expect(notice.ok).toBe(false);
    expect(notice.text).toContain('Нет остатка');
  });

  it('Ozon ещё не ответил — обещаем только то, что будет', () => {
    const notice = dispatchNotice({ ...ozon, marketplaceTracking: { stage: 'TO_SHIP', status: 'awaiting_packaging' } });
    expect(notice).toEqual({ ok: true, text: expect.stringContaining('в течение 15 минут') });
  });
});
