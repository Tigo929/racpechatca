import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi } from 'vitest';
import { canvasProductionApi } from '../../api/canvasProduction';
import type { OrderPhoto } from '../../types/index';
import { CanvasMoneySummary } from './CanvasMoney';
import { CanvasItemsTable } from './CanvasItemsTable';

vi.mock('../../api/canvasProduction', () => ({
  canvasProductionApi: { pricing: vi.fn() },
}));
vi.mock('../../context/useAuth', () => ({ useAuth: () => ({ user: { role: 'ADMIN' } }) }));

const order = {
  id: 'o182',
  productCategory: 'CANVAS',
  deliveryMethod: 'PRODUCTION_MSK',
  deliveryCost: 700,
  designDevelopmentCost: 500,
  totalOrder: 4040,
  items: [],
  canvasItems: [
    {
      id: 'i1', formatCanvas: '30 × 50 см, синтетика', sizeKey: '30x50', material: 'SYNTHETIC',
      quantity: 2, clientPrice: 1420, contractorPrice: 872,
      pricePosition: 2840, contractorCostPosition: 1744, profitPosition: 1096,
    },
  ],
} as unknown as OrderPhoto;

it('вверху и внизу карточки одна и та же прибыль — вместе с дизайном', async () => {
  vi.mocked(canvasProductionApi.pricing).mockResolvedValue({
    delivery: { cost: 700, price: 800 },
    materialLabels: { SYNTHETIC: 'Синтетика', COTTON: 'Хлопок' },
    sizes: [],
  });
  const { container } = render(
    <QueryClientProvider client={new QueryClient()}>
      <CanvasMoneySummary order={order} />
      <CanvasItemsTable order={order} />
    </QueryClientProvider>,
  );
  expect(await screen.findAllByText('Моя прибыль')).toHaveLength(2);
  const text = (container.textContent ?? '').replace(/\s/g, ' ');
  expect(text).toContain('Моя прибыль1 596 ₽В прибыли: холсты 1 096 ₽ + дизайн 500 ₽');
  expect(text).toContain('Клиент платит4 040 ₽Холсты2 840 ₽Разработка дизайна500 ₽Доставка700 ₽');
  expect(text).toContain('Отдаю2 444 ₽Подрядчику за холсты1 744 ₽Подрядчику за доставку700 ₽');
});
