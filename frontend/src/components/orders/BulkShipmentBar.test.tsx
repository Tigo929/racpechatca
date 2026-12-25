import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi } from 'vitest';
import { BulkShipmentBar } from './BulkShipmentBar';
import { ordersApi } from '../../api/orders';
import { ozonDeliveryApi, type DeliveryView } from '../../api/ozonDelivery';
import type { OrderPhoto } from '../../types/index';

vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

const order = (id: string, extra: Partial<OrderPhoto> = {}) =>
  ({
    id,
    numberOrder: `n-${id}`,
    productCategory: 'PHOTO',
    status: 'READY',
    deliveryMethod: 'OZON_PVZ',
    totalOrder: 800,
    prepaidAmount: 800,
    pickupPointId: '5',
    recipientName: 'Имя',
    recipientPhone: '+79990000000',
    ...extra,
  }) as unknown as OrderPhoto;

function setup(selected: OrderPhoto[]) {
  const onFinished = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <BulkShipmentBar selected={selected} onClear={vi.fn()} onFinished={onFinished} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Создать отгрузки' }));
  return onFinished;
}

const start = (n: number) => fireEvent.click(screen.getByRole('button', { name: `Создать отгрузки: ${n}` }));

describe('BulkShipmentBar', () => {
  const calls: string[] = [];
  let create: ReturnType<typeof vi.spyOn>;
  let update: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.restoreAllMocks();
    calls.length = 0;
    create = vi.spyOn(ozonDeliveryApi, 'create').mockImplementation(async (id) => {
      calls.push(`create ${id}`);
      return {} as DeliveryView;
    });
    update = vi.spyOn(ordersApi, 'update').mockImplementation(async (id) => {
      calls.push(`paid ${id}`);
      return {} as OrderPhoto;
    });
  });

  it('неоплаченный без отметки не отгружается, оплату никто не записывает', async () => {
    const onFinished = setup([order('a'), order('b', { prepaidAmount: 400 })]);
    expect(screen.getByText('Остаток 400 ₽')).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
    start(1);
    await waitFor(() => expect(onFinished).toHaveBeenCalledWith(['b']));
    expect(calls).toEqual(['create a']);
  });

  it('отметка «внесён» сначала записывает полную оплату, потом создаёт отгрузку', async () => {
    const b = order('b', { prepaidAmount: 400 });
    vi.spyOn(ordersApi, 'getById').mockResolvedValue(b);
    const onFinished = setup([order('a'), b]);
    fireEvent.click(screen.getByRole('checkbox', { name: /n-b оплачен полностью/ }));
    start(2);
    await waitFor(() => expect(onFinished).toHaveBeenCalledWith([]));
    expect(update).toHaveBeenCalledWith('b', { prepaidAmount: 800 });
    expect(calls).toEqual(['paid b', 'create a', 'create b']);
    expect(screen.getByRole('button', { name: 'Этикетки (2)' })).toBeInTheDocument();
  });

  it('сумма заказа изменилась — оплату не пишем и не отгружаем', async () => {
    const b = order('b', { prepaidAmount: 400 });
    vi.spyOn(ordersApi, 'getById').mockResolvedValue({ ...b, totalOrder: 1000 });
    const onFinished = setup([b]);
    fireEvent.click(screen.getByRole('button', { name: 'Все доплатили' }));
    start(1);
    await waitFor(() => expect(onFinished).toHaveBeenCalledWith(['b']));
    expect(calls).toEqual([]);
    expect(screen.getByText(/Сумма изменилась: не хватает 600 ₽/)).toBeInTheDocument();
  });

  it('отказ по одному заказу не останавливает остальные, нехватка баланса — останавливает', async () => {
    create.mockImplementation(async (id: string) => {
      calls.push(`create ${id}`);
      if (id === 'a') throw new Error('У получателя нет аккаунта Ozon');
      if (id === 'b') throw new Error('На балансе Ozon Доставки не хватает денег.');
      return {} as DeliveryView;
    });
    const onFinished = setup([order('a'), order('b'), order('c')]);
    start(3);
    await waitFor(() => expect(onFinished).toHaveBeenCalledWith(['a', 'b', 'c']));
    expect(calls).toEqual(['create a', 'create b']);
    expect(screen.getByText(/нет аккаунта Ozon/)).toBeInTheDocument();
    expect(screen.getByText(/Не создавали: на балансе Ozon/)).toBeInTheDocument();
  });

  it('без пункта выдачи отгрузить нельзя, и сказано почему', () => {
    setup([order('a', { pickupPointId: null })]);
    expect(screen.getByText(/Не заполнено: пункт выдачи/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Создать отгрузки: 0' })).toBeDisabled();
  });
});
