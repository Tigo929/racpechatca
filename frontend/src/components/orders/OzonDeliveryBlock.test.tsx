import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi } from 'vitest';
import { OzonDeliveryBlock } from './OzonDeliveryBlock';
import { ozonDeliveryApi, type DeliveryView } from '../../api/ozonDelivery';

vi.mock('react-hot-toast', () => ({ default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

/** Заявка с сайта — как на скриншоте владельца 24.11: пункт и получатель уже есть. */
const lead: DeliveryView = {
  configured: true,
  pickupPoint: { id: '45433', number: '454-33', address: 'Москва, Маломосковская улица, 14', schedule: 'ежедневно 10:00–22:00' },
  recipientName: 'Виктория Смирнова',
  recipientPhone: '+79161234567',
  blocker: 'Это ещё заявка — сначала переведите её в заказ.',
  defaultParcel: { weightG: 300, lengthMm: 250, widthMm: 180, heightMm: 30 },
  dropoffAddress: 'Сиреневый бульвар, 4/1',
  money: { clientPaid: 300, ozonCost: null, ozonCostIsEstimate: true, earned: null },
  shipment: null,
};

function show(view: DeliveryView) {
  vi.spyOn(ozonDeliveryApi, 'view').mockResolvedValue(view);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <OzonDeliveryBlock orderId="o1" />
    </QueryClientProvider>,
  );
}

describe('блок «Доставка Ozon»', () => {
  it('заполненное — текстом целиком, без обрезанных полей', async () => {
    show(lead);
    expect(await screen.findByText('Москва, Маломосковская улица, 14')).toBeInTheDocument();
    expect(screen.getByText('Виктория Смирнова')).toBeInTheDocument();
    expect(screen.getByText(/\+79161234567/)).toBeInTheDocument();
    expect(screen.getByText(/300 г · 25 × 18 × 3 см/)).toBeInTheDocument();
    // Полей ввода нет, пока не нажали карандаш.
    expect(screen.queryByPlaceholderText('Имя и фамилия')).toBeNull();
  });

  it('пока заявка — кнопка неактивна и сказано, что сделать', async () => {
    show(lead);
    expect(await screen.findByText(/сначала переведите её в заказ/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Создать отправление/ })).toBeDisabled();
  });

  it('карандаш открывает поля получателя', async () => {
    show(lead);
    fireEvent.click(await screen.findByRole('button', { name: 'Изменить получателя' }));
    expect(screen.getByPlaceholderText('Имя и фамилия')).toHaveValue('Виктория Смирнова');
  });

  // Заказ 20261201-008 уехал на имя и телефон соседнего: правка осталась
  // открытой, стрелкой перешли дальше, «Сохранить» записал прежние поля.
  it('перешли на другой заказ — в полях его получатель, а не прежний', async () => {
    const next: DeliveryView = { ...lead, recipientName: 'Второй Клиент', recipientPhone: '+79160000002' };
    const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
    // Оба заказа уже открывали: блок не показывает загрузку и не пересоздаётся сам.
    qc.setQueryData(['ozon-delivery', 'o1'], lead);
    qc.setQueryData(['ozon-delivery', 'o2'], next);
    const card = (id: string) => (
      <QueryClientProvider client={qc}>
        <OzonDeliveryBlock orderId={id} />
      </QueryClientProvider>
    );
    const { rerender } = render(card('o1'));
    fireEvent.click(screen.getByRole('button', { name: 'Изменить получателя' }));
    fireEvent.change(screen.getByPlaceholderText('Имя и фамилия'), { target: { value: 'Правка первого' } });

    rerender(card('o2'));
    expect(screen.queryByRole('button', { name: 'Сохранить' })).toBeNull();
    expect(screen.getByText('Второй Клиент')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Изменить получателя' }));
    expect(screen.getByPlaceholderText('Имя и фамилия')).toHaveValue('Второй Клиент');
    expect(screen.getByPlaceholderText('+7 900 000-00-00')).toHaveValue('+79160000002');
  });

  it('видно, в какой пункт нести посылку', async () => {
    show({ ...lead, dropoffAddress: 'Верхняя Первомайская улица, 47' });
    expect(await screen.findByText('Верхняя Первомайская улица, 47')).toBeInTheDocument();
  });

  it('пункт сдачи выбирается из списка и сохраняется сразу', async () => {
    const options = [
      { code: 'PERVOMAYSKAYA', address: 'Верхняя Первомайская улица, 47', isDefault: false },
      { code: 'SIRENEVY', address: 'Сиреневый бульвар, 4/1', isDefault: true },
    ];
    show({ ...lead, dropoff: 'SIRENEVY', dropoffOptions: options });
    const set = vi.spyOn(ozonDeliveryApi, 'setDelivery').mockResolvedValue({
      ...lead,
      dropoff: 'PERVOMAYSKAYA',
      dropoffAddress: 'Верхняя Первомайская улица, 47',
      dropoffOptions: options,
    });
    const select = await screen.findByLabelText(/Сдать в ПВЗ/);
    expect(select).toHaveValue('SIRENEVY');
    expect(screen.getByRole('option', { name: 'Сиреневый бульвар, 4/1 (по умолчанию)' })).toBeInTheDocument();
    fireEvent.change(select, { target: { value: 'PERVOMAYSKAYA' } });
    await vi.waitFor(() => expect(set).toHaveBeenCalledWith('o1', { dropoff: 'PERVOMAYSKAYA' }));
    await vi.waitFor(() => expect(screen.getByLabelText(/Сдать в ПВЗ/)).toHaveValue('PERVOMAYSKAYA'));
  });

  it('этикетка выписана — пункт показан, но не меняется', async () => {
    show({ ...lead, dropoffOptions: [], shipment: { status: 'APPROVED', parcel: lead.defaultParcel } as DeliveryView['shipment'] });
    expect(await screen.findByText('Сиреневый бульвар, 4/1')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Сдать в ПВЗ/)).toBeNull();
  });

  it('после отправки виден заработок', async () => {
    show({
      ...lead,
      blocker: null,
      money: { clientPaid: 300, ozonCost: 117, ozonCostIsEstimate: true, earned: 183 },
    });
    expect(await screen.findByText('+183 ₽')).toBeInTheDocument();
  });
  it('пункт выбирается по вставленному адресу и сохраняется нажатием', async () => {
    show({ ...lead, pickupPoint: null });
    vi.spyOn(ozonDeliveryApi, 'findPoints').mockResolvedValue({
      exact: true,
      points: [
        { id: 77, number: '56-27', name: null, type: 'PVZ', address: 'Москва, Сиреневый бульвар, 4/1', lat: 55.8, lng: 37.8, schedule: 'ежедневно 10:00–21:00', storageDays: 7 },
      ],
    });
    const set = vi.spyOn(ozonDeliveryApi, 'setDelivery').mockResolvedValue(lead);
    fireEvent.change(await screen.findByLabelText('Адрес пункта выдачи'), {
      target: { value: 'г. Москва, Сиреневый бульвар 4/1' },
    });
    fireEvent.click(await screen.findByText('Москва, Сиреневый бульвар, 4/1', {}, { timeout: 2000 }));
    expect(ozonDeliveryApi.findPoints).toHaveBeenCalledWith('г. Москва, Сиреневый бульвар 4/1');
    await vi.waitFor(() => expect(set).toHaveBeenCalledWith('o1', { pickupPoint: '77' }));
  });

  it('внесли доплату — кнопка включается без перезагрузки страницы', async () => {
    const unpaid = { ...lead, blocker: 'Клиент ещё не доплатил 500 ₽.' };
    const view = vi.spyOn(ozonDeliveryApi, 'view').mockResolvedValue(unpaid);
    const client = new QueryClient();
    const { rerender } = render(
      <QueryClientProvider client={client}>
        <OzonDeliveryBlock orderId="o1" revision="PRINTED|0" />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('button', { name: /Создать отправление/ })).toBeDisabled();

    view.mockResolvedValue({ ...lead, blocker: null });
    rerender(
      <QueryClientProvider client={client}>
        <OzonDeliveryBlock orderId="o1" revision="PRINTED|500" />
      </QueryClientProvider>,
    );
    await vi.waitFor(() =>
      expect(screen.getByRole('button', { name: /Создать отправление/ })).toBeEnabled(),
    );
  });
  it('«Оплачено полностью» в форме «Изменить» — кнопка включается сразу после сохранения', async () => {
    // Как в CRM: кэш свежий 30 секунд, а на время правки блок убран со страницы.
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
    const view = vi
      .spyOn(ozonDeliveryApi, 'view')
      .mockResolvedValue({ ...lead, blocker: 'Заказ не оплачен полностью: остаток 500 ₽.' });
    const first = render(
      <QueryClientProvider client={client}>
        <OzonDeliveryBlock orderId="o2" revision="PRINTED|500" />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('button', { name: /Создать отправление/ })).toBeDisabled();
    first.unmount();

    view.mockResolvedValue({ ...lead, blocker: null });
    render(
      <QueryClientProvider client={client}>
        <OzonDeliveryBlock orderId="o2" revision="PRINTED|1000" />
      </QueryClientProvider>,
    );
    await vi.waitFor(() =>
      expect(screen.getByRole('button', { name: /Создать отправление/ })).toBeEnabled(),
    );
  });
  it('получателя поменяли в «Изменить» заказа — это не несохранённая правка блока', async () => {
    const client = new QueryClient();
    const view = vi.spyOn(ozonDeliveryApi, 'view').mockResolvedValue({ ...lead, blocker: null });
    const { rerender } = render(
      <QueryClientProvider client={client}>
        <OzonDeliveryBlock orderId="o3" revision="READY|1056" />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('button', { name: /Создать отправление/ })).toBeEnabled();

    view.mockResolvedValue({ ...lead, blocker: null, recipientName: 'Виктория Иванова' });
    rerender(
      <QueryClientProvider client={client}>
        <OzonDeliveryBlock orderId="o3" revision="READY|1056|новое имя" />
      </QueryClientProvider>,
    );
    expect(await screen.findByText('Виктория Иванова')).toBeInTheDocument();
    expect(screen.queryByText('Изменения не сохранены')).toBeNull();
    expect(screen.getByRole('button', { name: /Создать отправление/ })).toBeEnabled();
  });
});

describe('отмена отправления', () => {
  const sent: DeliveryView = {
    ...lead,
    blocker: null,
    shipment: {
      status: 'APPROVED',
      ozonStatus: 'ready_for_shipping',
      postingNumber: '1-1',
      ozonOrderNumber: null,
      parcel: lead.defaultParcel,
      estimatedCost: 112,
      estimatedInsurance: 27,
      estimatedDays: 5,
      actualCost: null,
      createdAt: '2026-12-27T13:46:00.000Z',
      approvedAt: '2026-12-27T13:46:00.000Z',
      shippedAt: null,
      arrivedAt: null,
      deliveredAt: null,
      returnedAt: null,
      cancelledAt: null,
      lastSyncedAt: null,
      lastError: null,
    },
  };
  const withShipment = (over: Partial<NonNullable<DeliveryView['shipment']>>): DeliveryView => ({
    ...sent,
    shipment: { ...sent.shipment!, ...over },
  });

  it('ждём Ozon: видно, что отменяется, этикетки и второй отмены нет', async () => {
    show(withShipment({ cancelling: true }));
    expect(await screen.findByText('Отменяем…')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Статус обновится сам');
    expect(screen.queryByRole('button', { name: /Печать этикетки/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Отменить/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Создать отправление/ })).toBeNull();
  });

  it('отменено — можно создать новое, про старую этикетку сказано', async () => {
    show(withShipment({ status: 'CANCELLED', cancelledAt: '2026-12-27T13:47:41.000Z' }));
    expect(await screen.findByText(/этикетку уже напечатали, выбросьте/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Создать отправление/ })).toBeEnabled();
  });

  it('обычное отправление — как прежде', async () => {
    show(sent);
    expect(await screen.findByText('Готово — отнесите в ПВЗ')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Печать этикетки/ })).toBeEnabled();
    expect(screen.getByRole('button', { name: /Отменить/ })).toBeEnabled();
    expect(screen.queryByRole('status')).toBeNull();
  });
});
