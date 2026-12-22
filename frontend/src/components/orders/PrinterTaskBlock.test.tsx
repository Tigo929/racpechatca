import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi } from 'vitest';
import { PrinterTaskBlock } from './PrinterTaskBlock';
import type { CanvasFolder, PrinterTaskOverview } from '../../api/printerTask';

const { overview, folder, folderLink, create, submit } = vi.hoisted(() => ({
  overview: vi.fn(),
  folder: vi.fn(),
  folderLink: vi.fn(),
  create: vi.fn(async () => ({ id: 't1' })),
  submit: vi.fn(async () => ({})),
}));
vi.mock('../../api/printerTask', () => ({
  printerTaskApi: { overview, folder, folderLink, create, submit, addFile: vi.fn() },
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

const ready: CanvasFolder = {
  state: 'ready',
  name: '20261222-253',
  files: ['Холст 1.tif', 'Холст 2.tif'],
  bytes: 300 * 1024 * 1024,
  url: null,
  line: 'Макеты для печати (Яндекс Диск): ссылка появится при отправке',
  problem: null,
};
const missing: CanvasFolder = {
  ...ready,
  state: 'missing',
  name: null,
  files: [],
  bytes: 0,
  line: null,
  problem: 'Папки «20261222-253» в «4холсты» нет.',
};

async function open(patch: Partial<PrinterTaskOverview> = {}, disk = ready) {
  overview.mockResolvedValue({ ...base, ...patch });
  folder.mockResolvedValue(disk);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PrinterTaskBlock orderId="o1" />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Отправить подрядчику' }));
  await screen.findAllByText(disk.problem ?? /Папка на Диске/);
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
    true,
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

it('папка с номером заказа найдена — ссылка встаёт в текст сама', async () => {
  const preview = await open();
  expect(preview()).toContain('Макеты для печати (Яндекс Диск): ссылка появится при отправке');
  expect(screen.getByText('Холст 2.tif')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Отправить' })).toBeEnabled();
});

it('номер папки не сошёлся — отправить нельзя, пока не приложены файлы', async () => {
  const preview = await open({}, missing);
  expect(preview()).not.toContain('Яндекс Диск');
  const send = screen.getByRole('button', { name: 'Отправить' });
  expect(send).toBeDisabled();

  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File(['x'], 'холст.png', { type: 'image/png' })] } });
  await waitFor(() => expect(send).toBeEnabled());
  fireEvent.click(send);
  await waitFor(() => expect(submit).toHaveBeenCalled());
  expect(create).toHaveBeenCalledWith('o1', expect.any(String), base.details, false);
});

it('копируем текст уже с настоящей ссылкой', async () => {
  const writeText = vi.fn(async () => undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  folderLink.mockResolvedValue({ url: 'https://disk.yandex.ru/d/a', line: 'Макеты: https://disk.yandex.ru/d/a' });
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Скопировать текст' }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/\n\nМакеты: https:\/\/disk\.yandex\.ru\/d\/a$/)));
  expect(folderLink).toHaveBeenCalledWith('o1');
});
