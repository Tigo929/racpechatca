import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi } from 'vitest';
import { PrinterTaskBlock } from './PrinterTaskBlock';
import type { CanvasFolder, ContractorDeal, PrinterTaskOverview } from '../../api/printerTask';

const { overview, folder, folderLink, create, submit, patchDeal } = vi.hoisted(() => ({
  overview: vi.fn(),
  folder: vi.fn(),
  folderLink: vi.fn(),
  create: vi.fn(async () => ({ id: 't1' })),
  submit: vi.fn(async () => ({})),
  patchDeal: vi.fn(async () => ({})),
}));
vi.mock('../../api/printerTask', () => ({
  printerTaskApi: { overview, folder, folderLink, create, submit, patchDeal, addFile: vi.fn() },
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

const deal: ContractorDeal = {
  chatTitle: 'Холсты',
  test: false,
  readyAt: '2026-12-24T10:00:00Z',
  readyBy: 'Дао',
  deliveredAt: null,
  deliveredBy: null,
  paidTo: null,
  paidAmount: null,
  paidAt: null,
  paidBy: null,
  due: 1570,
  handsOver: true,
  photoCount: 2,
  photoUrl: 'https://t.me/c/1/20/5',
  messageUrl: 'https://t.me/c/1/10/4',
  bill: { cost: 1504, delivery: 700, taken: 0, owed: 2204, deliveryOverride: null, paid: false },
};

it('беседа подключена — она по умолчанию, проверка только по выбору', async () => {
  await open({ chats: [{ mode: 'LIVE', title: 'Холсты' }, { mode: 'TEST', title: 'Проба' }] }, missing);
  expect(screen.getByLabelText('Беседа «Холсты»')).toBeChecked();
  expect(screen.getByRole('button', { name: 'Отправить' })).toBeDisabled();

  // Проверке макеты не нужны, и кнопка говорит, что это проверка.
  fireEvent.click(screen.getByLabelText(/Проверка: беседа «Проба»/));
  fireEvent.click(screen.getByRole('button', { name: 'Отправить на проверку' }));
  await waitFor(() => expect(submit).toHaveBeenCalled());
  expect(create).toHaveBeenCalledWith('o1', expect.any(String), base.details, false, 'test');
});

it('есть только беседа для проверки — по умолчанию всё равно подрядчику лично', async () => {
  await open({ chats: [{ mode: 'TEST', title: 'Проба' }] });
  expect(screen.getByLabelText('Лично @daoartshop')).toBeChecked();
});

it('в карточке видно, что отметил подрядчик и сколько ему платить', async () => {
  await open({ deal });
  expect(screen.getByText(/подрядчик возьмёт 1\s570 ₽/)).toBeInTheDocument();
  expect(screen.getByText(/^2\s204 ₽$/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'фото: 2' })).toHaveAttribute('href', deal.photoUrl);

  fireEvent.click(screen.getByRole('button', { name: 'клиент оплатил нам' }));
  await waitFor(() => expect(patchDeal).toHaveBeenCalledWith('o1', { paidInFull: true }));
});

it('деньги отмечены — менять сумму «взять с клиента» уже нечего', async () => {
  await open({
    deal: { ...deal, deliveredAt: '2026-12-24T12:00:00Z', paidTo: 'CONTRACTOR', paidAmount: 1570, bill: { ...deal.bill, taken: 1570, owed: 634 } },
  });
  expect(screen.getByText(/взял подрядчик — 1\s570 ₽/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'клиент оплатил нам' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'изменить' })).not.toBeInTheDocument();
});
