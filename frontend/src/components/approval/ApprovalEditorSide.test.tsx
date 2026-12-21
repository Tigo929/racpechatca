import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi } from 'vitest';
import { ApprovalEditor } from './ApprovalEditor';
import { approvalsApi } from '../../api/approvals';
import type { PrintApproval } from '../../types';

vi.mock('../../api/approvals', () => ({
  approvalsApi: { get: vi.fn(), switchSide: vi.fn(), update: vi.fn() },
  mockupsApi: { list: vi.fn().mockResolvedValue([]) },
}));

const approval: PrintApproval = {
  id: 'approval', orderId: 'order', version: 1, status: 'DRAFT', shirtColor: 'Чёрный', shirtSize: 'XL',
  createdAt: '2026-12-21T19:00:00Z', updatedAt: '2026-12-21T19:00:00Z', finalizedAt: null,
  sides: {}, comment: null, previewFile: null, fileOutdated: false,
  requiredSides: ['BACK'], strictSides: true, canSwitchSide: true,
};

function show(row: PrintApproval) {
  vi.mocked(approvalsApi.get).mockResolvedValue(row);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
  render(<QueryClientProvider client={qc}><ApprovalEditor approvalId="approval" orderNumber="1" onClose={() => {}} /></QueryClientProvider>);
}

beforeEach(() => vi.clearAllMocks());

it('«Глаза» открываются на спине, перед включается одной кнопкой', async () => {
  vi.mocked(approvalsApi.switchSide).mockResolvedValue({ ...approval, requiredSides: ['FRONT'] });
  show(approval);

  expect(await screen.findByRole('button', { name: 'Спина' })).toHaveAttribute('aria-pressed', 'true');
  const front = screen.getByRole('button', { name: 'Лицевая сторона' });
  expect(front).toHaveAttribute('aria-pressed', 'false');

  fireEvent.click(screen.getByRole('button', { name: 'Спина' }));
  expect(approvalsApi.switchSide).not.toHaveBeenCalled();

  fireEvent.click(front);
  await waitFor(() => expect(approvalsApi.switchSide).toHaveBeenCalledWith('approval', 'FRONT'));
  await waitFor(() => expect(front).toHaveAttribute('aria-pressed', 'true'));
});

it('двусторонняя печать: кнопки только листают стороны и заказ не меняют', async () => {
  show({ ...approval, requiredSides: ['FRONT', 'BACK'], canSwitchSide: false });
  fireEvent.click(await screen.findByRole('button', { name: 'Спина' }));
  expect(screen.getByRole('button', { name: 'Спина' })).toHaveAttribute('aria-pressed', 'true');
  expect(approvalsApi.switchSide).not.toHaveBeenCalled();
});
