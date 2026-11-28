import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi } from 'vitest';
import { SiteCodeField } from './SiteCodeField';
import { ordersApi } from '../../api/orders';
import type { OrderPhoto } from '../../types/index';

vi.mock('../../api/orders', () => ({ ordersApi: { linkSiteCode: vi.fn() } }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

function show(order: Partial<OrderPhoto>) {
  const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <SiteCodeField order={{ id: 'o1', ...order } as OrderPhoto} />
    </QueryClientProvider>,
  );
}

describe('SiteCodeField', () => {
  it('sends the pasted client message to link the code', async () => {
    vi.mocked(ordersApi.linkSiteCode).mockResolvedValue({ id: 'o1', yclid: '1' } as OrderPhoto);
    show({});
    fireEvent.change(screen.getByLabelText('Код с сайта'), {
      target: { value: 'Здравствуйте! Код: K7M2H' },
    });
    fireEvent.click(screen.getByText('Привязать'));
    await waitFor(() =>
      expect(ordersApi.linkSiteCode).toHaveBeenCalledWith('o1', 'Здравствуйте! Код: K7M2H'),
    );
  });

  it('shows the ad source instead of the field when the order is attributed', () => {
    show({ yclid: 'abc' });
    expect(screen.queryByLabelText('Код с сайта')).toBeNull();
    expect(screen.getByText('клик Директа')).toBeTruthy();
  });
});
