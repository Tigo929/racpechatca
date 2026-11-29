import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi } from 'vitest';
import { ClientHistoryBanner } from './ClientHistoryBanner';
import { clientHistoryApi } from '../../api/clientHistory';

function show(data: Awaited<ReturnType<typeof clientHistoryApi.get>>) {
  vi.spyOn(clientHistoryApi, 'get').mockResolvedValue(data);
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <ClientHistoryBanner orderId="o1" />
    </QueryClientProvider>,
  );
}

const past = {
  id: 'p1',
  numberOrder: '20261101-005',
  createdAt: '2026-11-01T10:00:00Z',
  status: 'PAID',
  sourceOrder: 'AVITO',
  productCategory: 'PHOTO',
  totalOrder: 500,
  reviewLeft: true,
  reviewAskedAt: null,
};

describe('плашка «Клиент уже заказывал»', () => {
  it('отзыв уже был — так и сказано, просить не нужно', async () => {
    show({ orders: [past], reviewLeftOn: '20261101-005', reviewAskedOn: null });
    expect(await screen.findByText(/Клиент уже заказывал/)).toBeInTheDocument();
    expect(screen.getByText(/Отзыв уже оставлял \(заказ 20261101-005\)/)).toBeInTheDocument();
  });

  it('новый клиент — плашки нет', async () => {
    const { container } = show({ orders: [], reviewLeftOn: null, reviewAskedOn: null });
    await new Promise((r) => setTimeout(r, 20));
    expect(container).toBeEmptyDOMElement();
  });
});
