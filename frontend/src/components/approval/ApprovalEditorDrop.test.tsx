import { createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { beforeEach, expect, it, vi } from 'vitest';
import { ApprovalEditor } from './ApprovalEditor';
import { approvalsApi } from '../../api/approvals';
import type { PrintApproval } from '../../types';

vi.mock('../../api/approvals', () => ({
  approvalsApi: {
    get: vi.fn(),
    update: vi.fn(),
    switchSide: vi.fn(),
    uploadPrint: vi.fn(() => new Promise(() => undefined)),
  },
  mockupsApi: {
    list: vi.fn().mockResolvedValue([
      { id: 'f', key: 'f', title: 'Перед', color: 'Чёрный', side: 'FRONT', isActive: true, imageFile: null },
      { id: 'b', key: 'b', title: 'Спина', color: 'Чёрный', side: 'BACK', isActive: true, imageFile: null },
    ]),
  },
}));

const show = async (row: Partial<PrintApproval> = {}) => {
  vi.mocked(approvalsApi.get).mockResolvedValue({
    id: 'approval', orderId: 'order', version: 1, status: 'DRAFT', shirtColor: 'Чёрный', shirtSize: 'L',
    createdAt: '2026-12-25T09:00:00Z', updatedAt: '2026-12-25T09:00:00Z', finalizedAt: null,
    sides: {}, comment: null, previewFile: null, fileOutdated: false,
    requiredSides: ['FRONT'], strictSides: true, canSwitchSide: true,
    ...row,
  } as PrintApproval);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
  render(<QueryClientProvider client={qc}><ApprovalEditor approvalId="approval" orderNumber="1" onClose={() => {}} /></QueryClientProvider>);
  // Кнопка цвета появляется вместе с заготовками: без них принт не принимаем.
  await screen.findByRole('button', { name: 'Чёрный' });
};

const drag = (...files: File[]) => ({ dataTransfer: { types: ['Files'], files } });
const png = new File(['x'], 'принт.png', { type: 'image/png' });
const zone = () => screen.getByRole('dialog');

beforeEach(() => vi.clearAllMocks());

it('принт, брошенный в любое место окна, загружается на открытую сторону', async () => {
  await show({ requiredSides: ['FRONT', 'BACK'], canSwitchSide: false });
  fireEvent.click(screen.getByRole('button', { name: 'Спина' }));
  fireEvent.dragOver(zone(), drag(png));
  expect(screen.getByText('Отпустите — принт загрузится: спина')).toBeInTheDocument();
  // Мимо рамки, в поле комментария: всё равно принимаем.
  fireEvent.drop(screen.getByPlaceholderText(/отступ от горловины/), drag(png));
  await waitFor(() => expect(approvalsApi.uploadPrint).toHaveBeenCalledWith('approval', 'BACK', png, undefined));
  expect(screen.queryByText(/Отпустите —/)).toBeNull();
});

it('браузер не открывает брошенный файл вместо страницы', async () => {
  await show();
  const event = createEvent.drop(zone(), drag(png));
  fireEvent(zone(), event);
  expect(event.defaultPrevented).toBe(true);
});

it('неподходящий файл и два файла сразу — подсказка, загрузки нет', async () => {
  const error = vi.spyOn(toast, 'error');
  await show();
  fireEvent.drop(zone(), drag(new File(['x'], 'IMG_1.HEIC', { type: '' })));
  expect(error).toHaveBeenLastCalledWith(expect.stringContaining('HEIC'));
  fireEvent.drop(zone(), drag(new File(['x'], 'макет.psd', { type: '' })));
  expect(error).toHaveBeenLastCalledWith('Нужен файл PNG, JPG, WEBP или PDF');
  fireEvent.drop(zone(), drag(png, png));
  expect(error).toHaveBeenLastCalledWith('Перетащите один файл: на сторону ставится один принт');
  expect(approvalsApi.uploadPrint).not.toHaveBeenCalled();
});

it('нет заготовки под цвет — говорим об этом, а не молчим', async () => {
  const error = vi.spyOn(toast, 'error');
  await show({ shirtColor: 'Синий' });
  fireEvent.drop(zone(), drag(png));
  expect(error).toHaveBeenLastCalledWith(expect.stringContaining('Нет шаблона мокапа'));
  expect(approvalsApi.uploadPrint).not.toHaveBeenCalled();
});
