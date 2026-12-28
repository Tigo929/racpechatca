import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi } from 'vitest';
import { CanvasItemsTable } from './CanvasItemsTable';
import { canvasProductionApi } from '../../api/canvasProduction';
import type { OrderPhoto } from '../../types';

/**
 * Откуда взялся долг производству и торговля в минус.
 *
 * Владелец называет цену клиенту прямо в этот момент, поэтому карточка
 * обязана говорить две вещи: сколько стоит размер по оптовому прайсу (это
 * и есть долг производству) и что заказ уходит ниже себестоимости. Красная
 * цифра со знаком второго не говорит — её читают как заработок.
 *
 * Прежняя система «розница минус 20%» отменена, и подпись «розница … − 20%»
 * в интерфейсе появляться не должна: по ней себестоимость выше настоящей,
 * а решение о цене принимается по этой самой подписи.
 */

vi.mock('../../api/orders', () => ({
  ordersApi: {
    addCanvasItem: vi.fn(),
    updateCanvasItem: vi.fn(),
    deleteCanvasItem: vi.fn(),
  },
}));
vi.mock('../../api/canvasProduction', () => ({
  canvasProductionApi: { pricing: vi.fn() },
}));
vi.mock('../../context/useAuth', () => ({ useAuth: () => ({ user: { role: 'ADMIN' } }) }));

/** 20×30 синтетика: 630 ₽ клиенту, 470 ₽ производству — строка из прайса. */
const pricing = () => ({
  delivery: { cost: 700, price: 800 },
  materialLabels: { SYNTHETIC: 'Синтетика', COTTON: 'Хлопок' },
  sizes: [
    {
      key: '20x30',
      label: '20 × 30 см',
      widthCm: 20,
      heightCm: 30,
      retail: { SYNTHETIC: 630, COTTON: 780 },
      wholesale: { SYNTHETIC: 470, COTTON: 590 },
      cost: { SYNTHETIC: 470, COTTON: 590 },
      /* Витринная цена: по ней подставляется «клиент / шт» при смене размера. */
      clientPrice: 630,
    },
  ],
});

/** Заказ с одной позицией холста. */
const order = (
  clientPrice: number,
  contractorPrice: number,
  discountAmount = 0,
): OrderPhoto =>
  ({
    id: 'ord-1',
    numberOrder: '20260924-001',
    deliveryMethod: 'PICKUP',
    deliveryCost: 0,
    designDevelopmentCost: 0,
    discountAmount,
    canvasItems: [
      {
        id: 'item-1',
        formatCanvas: '20 × 30 см, синтетика',
        sizeKey: '20x30',
        material: 'SYNTHETIC',
        quantity: 1,
        clientPrice,
        contractorPrice,
        pricePosition: clientPrice,
        contractorCostPosition: contractorPrice,
        profitPosition: clientPrice - contractorPrice,
      },
    ],
  }) as unknown as OrderPhoto;

function show(row: OrderPhoto) {
  vi.mocked(canvasProductionApi.pricing).mockResolvedValue(pricing());
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <CanvasItemsTable order={row} />
    </QueryClientProvider>,
  );
}

beforeEach(() => vi.clearAllMocks());

it('цена производства подписана оптовым прайсом, а не розницей со скидкой', async () => {
  show(order(2500, 470));
  // Строку правим — в ней и видно, откуда взялся долг производству.
  fireEvent.click(await screen.findByLabelText('Редактировать позицию'));
  expect(await screen.findByText(/опт 470/)).toBeInTheDocument();
  // 630 − 20% = 504: себестоимость по отменённой договорённости.
  expect(screen.queryByText(/розница/)).not.toBeInTheDocument();
  expect(screen.queryByText(/− 20%/)).not.toBeInTheDocument();
  expect(screen.queryByText(/504/)).not.toBeInTheDocument();
});

it('лак входит в цену за штуку и у клиента, и у подрядчика', async () => {
  vi.mocked(canvasProductionApi.pricing).mockResolvedValue(pricing() as never);
  const withVarnish = order(630, 470);
  Object.assign(withVarnish.canvasItems![0], {
    varnish: true,
    varnishClientPrice: 200,
    varnishContractorPrice: 90,
    pricePosition: 830,
    contractorCostPosition: 560,
    profitPosition: 270,
  });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <CanvasItemsTable order={withVarnish} />
    </QueryClientProvider>,
  );
  const cells = screen.getAllByRole('cell');
  expect(cells[2]).toHaveTextContent(/^830\s₽холст 630\s₽\+ допы 200\s₽$/);
  expect(cells[3]).toHaveTextContent(/^560\s₽холст 470\s₽\+ допы 90\s₽$/);

  // В правке: в поле — цена полотна, рядом — сколько выходит с допами.
  fireEvent.click(screen.getByRole('button', { name: 'Редактировать позицию' }));
  expect(screen.getByLabelText('Цена клиента за штуку')).toHaveValue(630);
  expect(screen.getByText(/с допами 830\s₽/)).toBeInTheDocument();
});
