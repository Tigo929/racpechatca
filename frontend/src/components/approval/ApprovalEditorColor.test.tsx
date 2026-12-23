import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi } from 'vitest';
import { ApprovalEditor } from './ApprovalEditor';
import { approvalsApi } from '../../api/approvals';
import type { PrintApproval } from '../../types';

/**
 * Цвет футболки из заявки с сайта.
 *
 * Сайт писал «Чёрная», заготовка называется «Чёрный»: редактор ругался на
 * расхождение, которого нет, и к предупреждению привыкли — на белую футболку
 * ушёл лист с чёрной.
 */
vi.mock('../../api/approvals', () => ({
  approvalsApi: { get: vi.fn(), switchSide: vi.fn(), update: vi.fn() },
  mockupsApi: {
    list: vi.fn().mockResolvedValue([
      { id: 'b', key: 'b', title: 'Чёрная', color: 'Чёрный', side: 'FRONT', isActive: true, imageFile: null },
      { id: 'w', key: 'w', title: 'Белая', color: 'Белый', side: 'FRONT', isActive: true, imageFile: null },
    ]),
  },
}));

function show(itemColor: string, shirtColor: string) {
  vi.mocked(approvalsApi.get).mockResolvedValue({
    id: 'approval', orderId: 'order', version: 1, status: 'DRAFT', shirtColor, shirtSize: 'L',
    createdAt: '2026-12-23T12:00:00Z', updatedAt: '2026-12-23T12:00:00Z', finalizedAt: null,
    sides: {}, comment: null, previewFile: null, fileOutdated: false,
    requiredSides: ['FRONT'], strictSides: true, canSwitchSide: true,
    itemId: 'item', item: { id: 'item', color: itemColor, size: 'L', quantity: 1 },
  } as PrintApproval);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  render(<QueryClientProvider client={qc}><ApprovalEditor approvalId="approval" orderNumber="1" onClose={() => {}} /></QueryClientProvider>);
}

it.each([
  ['Чёрная', 'Чёрный', 'Чёрный'],
  ['Белая', 'Белый', 'Белый'],
  // Черновик, созданный раньше: цвет в нём ещё «Чёрная».
  ['Чёрная', 'Чёрная', 'Чёрный'],
])('в заказе «%s», на листе «%s» — цвет выбран, расхождения нет', async (item, sheet, button) => {
  show(item, sheet);
  expect(await screen.findByRole('button', { name: button })).toHaveClass('border-amber-500');
  expect(screen.queryByText(/В позиции заказа/)).toBeNull();
});

it('настоящее расхождение видно', async () => {
  show('Белая', 'Чёрный');
  expect(await screen.findByText(/В позиции заказа — Белый/)).toBeInTheDocument();
});
