import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { approvalsApi } from '../../api/approvals';
import { eyesLayoutsApi, type EyesLayout } from '../../api/eyesLayouts';
import type { ItemTshirt, PrintApproval } from '../../types/index';
import { LayoutsBlock } from '../print-editor/LayoutsBlock';
import { saveBlob } from '../print-editor/render';
import { renderPrintPng } from './print-file';

vi.mock('../../api/eyesLayouts', () => ({
  eyesLayoutsApi: {
    list: vi.fn(),
    create: vi.fn(),
    save: vi.fn(),
    uploadPhoto: vi.fn(),
    fetchPhoto: vi.fn(),
    askOverview: vi.fn(() => new Promise(() => undefined)),
  },
}));
vi.mock('../../api/approvals', () => ({
  approvalsApi: { list: vi.fn(), create: vi.fn(), uploadPrint: vi.fn() },
}));
vi.mock('../approval/ApprovalEditor', () => ({
  ApprovalEditor: () => <p>лист открыт</p>,
}));
vi.mock('./print-file', () => ({
  renderPrintPng: vi.fn(() => Promise.resolve(new Blob(['png']))),
  renderPrintPdf: vi.fn(() => Promise.resolve(new Blob(['pdf']))),
}));
vi.mock('../print-editor/render', async (original) => ({
  ...(await original<typeof import('../print-editor/render')>()),
  saveBlob: vi.fn(),
}));

const jpg = new Blob(['photo'], { type: 'image/jpeg' });
const item = {
  id: 'a',
  marketplaceArticle: 'eyes-black-XL',
  template: 'custom',
  color: 'Чёрный',
  size: 'XL',
  quantity: 1,
  printLocation: 'FRONT',
} as ItemTshirt;
const layout = {
  id: 'l1',
  orderId: 'o1',
  itemId: 'a',
  kind: 'custom',
  state: {},
  photoFile: 'photo.jpg',
  photoWidth: 3000,
  photoHeight: 4000,
} as EyesLayout;

function show(rows: EyesLayout[], shirt = item) {
  vi.mocked(eyesLayoutsApi.list).mockResolvedValue(rows);
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <LayoutsBlock
        orderId="o1"
        orderNumber="20261225-1"
        displayNumber="0181759823-0170"
        tshirtItems={[shirt]}
      />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(eyesLayoutsApi.fetchPhoto).mockResolvedValue(jpg);
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => vi.unstubAllGlobals());

const press = async (name: string) =>
  fireEvent.click(await screen.findByRole('button', { name }));

it('бросили фото — макет заведён сам и стоит на 28,5 см по длинной стороне', async () => {
  const empty = { ...layout, photoFile: null };
  vi.mocked(eyesLayoutsApi.create).mockResolvedValue(empty);
  vi.mocked(eyesLayoutsApi.save).mockResolvedValue(empty);
  vi.mocked(eyesLayoutsApi.uploadPhoto).mockResolvedValue(layout);
  show([]);
  const file = new File(['x'], 'photo.jpg', { type: 'image/jpeg' });
  fireEvent.drop(await screen.findByText('Перетащите фото сюда или нажмите'), {
    dataTransfer: { types: ['Files'], files: [file] },
  });
  expect(await screen.findByLabelText('Высота, см')).toHaveValue('28,5');
  expect(screen.getByLabelText('Ширина, см')).toHaveValue('21,4');
  expect(eyesLayoutsApi.create).toHaveBeenCalledWith('o1', 'custom', 'a');
  expect(eyesLayoutsApi.uploadPhoto).toHaveBeenCalledWith('l1', file);
});

it('размер правят здесь же, файл собирается уже новым, имя — номер заказа', async () => {
  vi.mocked(eyesLayoutsApi.save).mockResolvedValue(layout);
  show([layout]);
  const width = await screen.findByLabelText('Ширина, см');
  fireEvent.change(width, { target: { value: '30' } });
  fireEvent.blur(width);
  await waitFor(() =>
    expect(screen.getByLabelText('Высота, см')).toHaveValue('40'),
  );
  expect(eyesLayoutsApi.save).toHaveBeenCalledWith('l1', {
    longMm: 400,
    side: 'FRONT',
  });
  await press('PNG');
  await waitFor(() =>
    expect(saveBlob).toHaveBeenCalledWith(
      expect.any(Blob),
      '0181759823-0170.png',
    ),
  );
  expect(renderPrintPng).toHaveBeenCalledWith(jpg, 400);
});

it('в согласование уходит исходное фото клиента и размер в сантиметрах', async () => {
  vi.mocked(approvalsApi.list).mockResolvedValue([]);
  vi.mocked(approvalsApi.create).mockResolvedValue({
    id: 'p1',
    requiredSides: ['BACK'],
  } as PrintApproval);
  show([layout], { ...item, printLocation: 'BACK' });
  await press('В согласование');
  expect(await screen.findByText('лист открыт')).toBeInTheDocument();
  const [id, side, file, size] = vi.mocked(approvalsApi.uploadPrint).mock
    .calls[0];
  expect([id, side, size]).toEqual([
    'p1',
    'BACK',
    { widthMm: 214, heightMm: 285 },
  ]);
  expect(file.type).toBe('image/jpeg');
});

it('вписали размер и сразу нажали «В согласование» — уходит новый размер', async () => {
  vi.mocked(eyesLayoutsApi.save).mockResolvedValue(layout);
  vi.mocked(approvalsApi.list).mockResolvedValue([]);
  vi.mocked(approvalsApi.create).mockResolvedValue({
    id: 'p1',
  } as PrintApproval);
  show([layout]);
  const height = await screen.findByLabelText('Высота, см');
  const button = screen.getByRole('button', { name: 'В согласование' });
  act(() => {
    fireEvent.change(height, { target: { value: '40' } });
    fireEvent.blur(height);
    button.click();
  });
  await waitFor(() => expect(approvalsApi.uploadPrint).toHaveBeenCalled());
  expect(vi.mocked(approvalsApi.uploadPrint).mock.calls[0][3]).toEqual({
    widthMm: 300,
    heightMm: 400,
  });
});

it('печать с двух сторон: места два, каждое фото на своей стороне', async () => {
  show([{ ...layout, state: { longMm: 285, side: 'BACK' } }], {
    ...item,
    printLocation: 'FRONT_BACK',
  });
  expect(await screen.findByText(/, спереди$/)).toBeInTheDocument();
  expect(screen.getByText(/, на спине$/)).toBeInTheDocument();
  expect(
    screen.getAllByText('Перетащите фото сюда или нажмите'),
  ).toHaveLength(1);
});
