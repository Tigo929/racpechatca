import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi } from 'vitest';
import { PrinterTaskBlock } from './PrinterTaskBlock';
import type { PrinterTaskOverview } from '../../api/printerTask';

const { overview, create, submit } = vi.hoisted(() => ({
  overview: vi.fn(),
  create: vi.fn(async () => ({ id: 't1' })),
  submit: vi.fn(async () => ({})),
}));
vi.mock('../../api/printerTask', () => ({
  printerTaskApi: { overview, create, submit, addFile: vi.fn() },
}));

const base: PrinterTaskOverview = {
  recipient: 'daoartshop',
  deliveryMethod: 'PRODUCTION_MSK',
  draftText: 'Заказ 1\n\n• Холст 30×40 см — 1 шт',
  details: { name: 'Елена', phone: '+79990000001', address: 'Ладожская 1, кв 2', wish: '', collect: 1570 },
  totalOrder: 3140,
  prepaidAmount: null,
  prepayAsked: null,
  contractorCollect: null,
  tasks: [],
};

async function open(patch: Partial<PrinterTaskOverview> = {}) {
  overview.mockResolvedValue({ ...base, ...patch });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PrinterTaskBlock orderId="o1" />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Отправить подрядчику' }));
  return () => screen.getByTestId('contractor-preview').textContent ?? '';
}

beforeEach(() => vi.clearAllMocks());

it('доставка: поля попадают в задание и сохраняются в заказе', async () => {
  const preview = await open();
  expect(preview()).toContain('Адрес: Ладожская 1, кв 2');
  expect(preview()).toContain('Получатель: Елена, +79990000001');
  expect(screen.getByText(/Предоплата в заказе не записана/)).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText('Взять с клиента, ₽'), { target: { value: '2000' } });
  fireEvent.change(screen.getByLabelText('Когда удобно клиенту'), { target: { value: '22.12' } });
  expect(preview()).toMatch(/Остаток оплаты: 2\s000 ₽/);
  expect(preview()).toContain('Когда удобно: 22.12');

  fireEvent.click(screen.getByRole('button', { name: 'Отправить' }));
  await waitFor(() => expect(submit).toHaveBeenCalledWith('t1'));
  expect(create).toHaveBeenCalledWith(
    'o1',
    expect.stringContaining('Когда удобно: 22.12'),
    { ...base.details, wish: '22.12', collect: 2000 },
  );
});

it('самовывоз: адреса нет, есть кто заберёт и сколько взять', async () => {
  const preview = await open({ deliveryMethod: 'PICKUP', prepaidAmount: 3140, details: { ...base.details, collect: 0 } });
  expect(screen.queryByLabelText('Адрес доставки')).not.toBeInTheDocument();
  expect(preview()).toContain('Заберёт: Елена');
  expect(preview()).toContain('клиент всё оплатил');
});

it('в пункт выдачи отправляем сами — данных клиента подрядчик не видит', async () => {
  const preview = await open({ deliveryMethod: 'OZON_PVZ' });
  expect(screen.queryByLabelText('Телефон клиента')).not.toBeInTheDocument();
  expect(preview()).not.toContain('Елена');
  expect(preview()).not.toContain('Остаток');
});

it('не хватает адреса или телефона — предупреждаем, но не запрещаем', async () => {
  await open({ details: { ...base.details, address: '', phone: '' } });
  expect(screen.getByText(/Не заполнено: адрес и телефон/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Отправить' })).toBeEnabled();
});

it('пустой файл не попадает в задание', async () => {
  await open();
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File([], 'з.png', { type: 'image/png' }), new File(['x'], 'холст.png', { type: 'image/png' })] } });
  expect(await screen.findByText(/Файлов: 1/)).toBeInTheDocument();
});
