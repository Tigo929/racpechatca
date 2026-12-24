import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import { StatusStepper } from './StatusStepper';
import { ordersApi } from '../../api/orders';
import type { EnumStatus, OrderPhoto } from '../../types';

/**
 * Сигнал «с заказом на этом шаге закончили».
 *
 * По нему карточка уходит на следующий заказ, поэтому важно и когда он есть,
 * и когда его нет: вернули статус назад — заказ переделывают, и уводить
 * с него нельзя; сервер отказал — тем более.
 */

vi.mock('../../context/useAuth', () => ({
  useAuth: () => ({ user: { role: 'ADMIN' } }),
}));
vi.mock('../../api/orders', () => ({ ordersApi: { updateStatus: vi.fn() } }));
vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

const order = (status: EnumStatus) =>
  ({
    id: 'order',
    productCategory: 'TSHIRT',
    isMarketplacePrint: true,
    deliveryMethod: 'PICKUP',
    status,
  }) as unknown as OrderPhoto;

function show(status: EnumStatus) {
  const moved = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <StatusStepper order={order(status)} onMovedForward={moved} />
    </QueryClientProvider>,
  );
  return moved;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(ordersApi.updateStatus).mockImplementation(async (_id, dto) =>
    order(dto.status),
  );
});

it('шаг вперёд — сигнал есть', async () => {
  const moved = show('NEW');
  fireEvent.click(screen.getByRole('button', { name: 'На согласовании' }));
  await waitFor(() => expect(moved).toHaveBeenCalledTimes(1));
});

it('шаг назад — остаёмся на заказе', async () => {
  const moved = show('SENT');
  fireEvent.click(screen.getByRole('button', { name: 'На согласовании' }));
  await waitFor(() => expect(ordersApi.updateStatus).toHaveBeenCalled());
  await new Promise((r) => setTimeout(r, 0));
  expect(moved).not.toHaveBeenCalled();
});

it('сервер отказал — остаёмся на заказе', async () => {
  vi.mocked(ordersApi.updateStatus).mockRejectedValue(new Error('нельзя'));
  const moved = show('NEW');
  fireEvent.click(screen.getByRole('button', { name: 'На согласовании' }));
  await waitFor(() => expect(ordersApi.updateStatus).toHaveBeenCalled());
  await new Promise((r) => setTimeout(r, 0));
  expect(moved).not.toHaveBeenCalled();
});
