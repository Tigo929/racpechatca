import { fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { OrderPaymentBlock } from './OrderPaymentBlock';
import type { OrderPhoto } from '../../types/index';

function show(patch: Partial<OrderPhoto>) {
  const onUpdate = vi.fn();
  const order = { id: 'o1', status: 'NEW', totalOrder: 1500, prepaidAmount: null, prepayAsked: 500, prepayAskedAt: '2026-12-19T10:00:00Z', ...patch } as OrderPhoto;
  const { container } = render(<OrderPaymentBlock order={order} pending={false} onUpdate={onUpdate} />);
  return { onUpdate, text: () => (container.textContent ?? '').replace(/\s/g, ' ') };
}

it('допы добавили — предоплата по счёту прежняя, растёт остаток', () => {
  const { text, onUpdate } = show({});
  expect(text()).toContain('Предоплата по счёту500 ₽');
  expect(text()).toContain('Остаток к доплате1 000 ₽');
  fireEvent.click(screen.getByRole('button', { name: /Клиент внёс 500/ }));
  expect(onUpdate).toHaveBeenCalledWith({ prepaidAmount: 500 });
});

it('клиент ещё не платил — предоплату можно пересчитать', () => {
  const { onUpdate } = show({});
  fireEvent.click(screen.getByRole('button', { name: /пересчитать на 750/ }));
  expect(onUpdate).toHaveBeenCalledWith({ recalcPrepay: true });
});

it('сумма не менялась — пересчитывать нечего', () => {
  show({ totalOrder: 1000 });
  expect(screen.queryByRole('button', { name: /пересчитать/ })).not.toBeInTheDocument();
});

it('оплату записали — кнопок нет', () => {
  const { text } = show({ prepaidAmount: 600 });
  expect(text()).toContain('Предоплата внесена600 ₽');
  expect(text()).toContain('Остаток к доплате900 ₽');
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

it('счёта не было — половина нынешней суммы', () => {
  const { text } = show({ prepayAsked: null, prepayAskedAt: null });
  expect(text()).toContain('Предоплата (ориентир 50%)750 ₽');
});
