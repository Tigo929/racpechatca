import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import { ApprovalEditor } from './ApprovalEditor';
import { approvalsApi } from '../../api/approvals';
import { saveBlob } from '../print-editor/render';
import type { PrintApproval } from '../../types';

vi.mock('../../api/approvals', () => ({
  approvalsApi: {
    get: vi.fn(),
    update: vi.fn().mockResolvedValue({}),
    preview: vi.fn(),
    finalize: vi.fn(),
    download: vi.fn(),
    fetchPrint: vi.fn(() => new Promise(() => undefined)),
  },
  mockupsApi: {
    list: vi.fn().mockResolvedValue([
      { id: 'f', key: 'f', title: 'Перед', color: 'Чёрный', side: 'FRONT', isActive: true, imageFile: null },
    ]),
  },
}));
vi.mock('../print-editor/render', () => ({ saveBlob: vi.fn() }));

/** Исполнителю — красное примечание, клиенту — чистый лист. */
const row = {
  id: 'approval', orderId: 'order', version: 1, status: 'DRAFT', shirtColor: 'Чёрный', shirtSize: 'L',
  createdAt: '2026-12-25T09:00:00Z', updatedAt: '2026-12-25T09:00:00Z', finalizedAt: null,
  comment: null, previewFile: null, partnerFile: null, fileOutdated: false,
  requiredSides: ['FRONT'], strictSides: true, canSwitchSide: false,
  sides: {
    FRONT: {
      templateKey: 'f', printFile: 'p.webp', printOriginalName: 'p.png', printWidthPx: 3366, printHeightPx: 1547,
      widthMm: 285, heightMm: 131, lockRatio: true, x: 0.5, y: 0.4, rotation: 0,
    },
  },
} as unknown as PrintApproval;

const show = async (over: Partial<PrintApproval>, clientByHand = false) => {
  vi.mocked(approvalsApi.get).mockResolvedValue({ ...row, ...over });
  vi.mocked(approvalsApi.finalize).mockResolvedValue({
    ...row, ...over, previewFile: 'c.png', partnerFile: over.comment ? 'p.png' : null,
  });
  const onClose = vi.fn();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <ApprovalEditor approvalId="approval" orderNumber="1" clientByHand={clientByHand} onClose={onClose} />
    </QueryClientProvider>,
  );
  await screen.findByRole('button', { name: 'Чёрный' });
  return onClose;
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(approvalsApi.download).mockImplementation((_id, reader) =>
    Promise.resolve({ blob: new Blob([reader]), filename: `${reader}.png` }),
  );
  vi.mocked(approvalsApi.preview).mockResolvedValue(new Blob(['x']));
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
});

const saved = () => vi.mocked(saveBlob).mock.calls.map(([, filename]) => filename);

it.each([
  { name: 'без примечания — один лист', comment: null, byHand: true, files: ['client.png'] },
  { name: 'клиенту шлёт CRM — скачивается лист исполнителя', comment: 'Отступ 7 см', byHand: false, files: ['partner.png'] },
  { name: 'клиенту шлёт человек — скачиваются оба', comment: 'Отступ 7 см', byHand: true, files: ['client.png', 'partner.png'] },
])('«Готово»: $name', async ({ comment, byHand, files }) => {
  const onClose = await show({ comment }, byHand);
  fireEvent.click(screen.getByRole('button', { name: 'Готово' }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(saved()).toEqual(files);
});

it('только что набранное примечание уходит на сервер до сборки листа', async () => {
  const onClose = await show({});
  fireEvent.change(screen.getByLabelText('Примечание для исполнителя'), { target: { value: 'Принт под сердцем' } });
  fireEvent.click(screen.getByRole('button', { name: 'Готово' }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(approvalsApi.update).toHaveBeenCalledWith('approval', expect.objectContaining({ comment: 'Принт под сердцем' }));
  expect(vi.mocked(approvalsApi.update).mock.invocationCallOrder[0])
    .toBeLessThan(vi.mocked(approvalsApi.finalize).mock.invocationCallOrder[0]);
});

it('предпросмотр открывает лист клиента, лист с примечанием — по кнопке', async () => {
  await show({ comment: 'Отступ 7 см' });
  fireEvent.click(screen.getByRole('button', { name: 'Предпросмотр' }));
  expect(await screen.findByRole('button', { name: 'Увидит клиент' })).toHaveAttribute('aria-pressed', 'true');
  expect(approvalsApi.preview).toHaveBeenLastCalledWith('approval', 'client');
  fireEvent.click(screen.getByRole('button', { name: 'Увидит исполнитель' }));
  await waitFor(() => expect(approvalsApi.preview).toHaveBeenLastCalledWith('approval', 'partner'));
});

it('без примечания в предпросмотре выбирать нечего', async () => {
  await show({});
  fireEvent.click(screen.getByRole('button', { name: 'Предпросмотр' }));
  await screen.findByAltText('Предпросмотр согласования');
  expect(approvalsApi.preview).toHaveBeenLastCalledWith('approval', 'client');
  expect(screen.queryByRole('button', { name: 'Увидит исполнитель' })).toBeNull();
});
