import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi } from 'vitest';
import { BulkAssignBar } from './BulkAssignBar';
import { ordersApi } from '../../api/orders';
import { usersApi } from '../../api/users';
import type { AppUser, OrderPhoto } from '../../types/index';

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

const order = (id: string, numberOrder: string) =>
  ({ id, numberOrder, productCategory: 'PHOTO', status: 'NEW', executorId: null }) as unknown as OrderPhoto;

it('назначает выбранные заказы выбранному исполнителю и показывает не прошедшие', async () => {
  vi.spyOn(usersApi, 'getAll').mockResolvedValue([
    { id: 'u1', username: 'Лёха', role: 'EXECUTOR', isActive: true, activeOrdersCount: 3, rateBasisPoints: 1000 },
    { id: 'u2', username: 'Админ', role: 'ADMIN', isActive: true, rateBasisPoints: null },
  ] as unknown as AppUser[]);
  const spy = vi.spyOn(ordersApi, 'bulkAssign').mockResolvedValue({
    assigned: 1,
    failed: 1,
    results: [
      { id: 'a', numberOrder: '1001', ok: true },
      { id: 'b', numberOrder: '1002', ok: false, error: 'Исполнитель уже назначен' },
    ],
  });
  const onFinished = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <BulkAssignBar selected={[order('a', '1001'), order('b', '1002')]} onClear={vi.fn()} onFinished={onFinished} />
    </QueryClientProvider>,
  );

  fireEvent.click(screen.getByRole('button', { name: /Назначить исполнителя/ }));
  const submit = screen.getByRole('button', { name: 'Назначить' });
  expect(submit).toBeDisabled();
  fireEvent.click(await screen.findByRole('radio', { name: /Лёха/ }));
  expect(screen.queryByRole('radio', { name: /Админ/ })).not.toBeInTheDocument();
  fireEvent.click(submit);

  await waitFor(() => expect(onFinished).toHaveBeenCalledWith(['b']));
  expect(spy).toHaveBeenCalledWith(['a', 'b'], 'u1');
  expect(await screen.findByText(/уже назначен/)).toBeInTheDocument();
});
