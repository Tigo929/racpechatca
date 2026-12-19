import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { vi } from 'vitest';
import { ordersApi } from '../../api/orders';
import type { OrderPhoto } from '../../types/index';
import type { OrderMoney } from '../../utils/order-money';
import { OrderMoneyDetails, OrderMoneySummary } from './OrderMoney';

vi.mock('../../api/orders', () => ({ ordersApi: { money: vi.fn() } }));
const auth = vi.hoisted(() => ({ role: 'ADMIN' }));
vi.mock('../../context/useAuth', () => ({ useAuth: () => ({ user: auth }) }));

/** Заказ 20261218-182 со снимка владельца: 2 холста, дизайн, доставка. */
const MONEY: OrderMoney = {
  clientTotal: 4040,
  income: [
    { label: 'Холсты', value: 2840 },
    { label: 'Разработка дизайна', value: 500 },
    { label: 'Доставка', value: 700 },
  ],
  paidTotal: 2444,
  costs: [
    { label: 'Подрядчику за холсты', value: 1744 },
    { label: 'Подрядчику за доставку', value: 700 },
  ],
  profit: 1596,
  parts: [
    { label: 'холсты', value: 1096 },
    { label: 'дизайн', value: 500 },
  ],
  notes: [],
};

function show(money: OrderMoney, patch: Partial<OrderPhoto> = {}) {
  vi.mocked(ordersApi.money).mockResolvedValue(money);
  const order = { id: 'o182', items: [{ pricePosition: 1 }], ...patch } as unknown as OrderPhoto;
  const { container } = render(
    <QueryClientProvider client={new QueryClient()}>
      <OrderMoneySummary order={order} />
      <OrderMoneyDetails order={order} />
    </QueryClientProvider>,
  );
  return () => (container.textContent ?? '').replace(/\s/g, ' ');
}

beforeEach(() => {
  vi.clearAllMocks();
  auth.role = 'ADMIN';
});

it('вверху и внизу карточки одна и та же прибыль — вместе с дизайном', async () => {
  const text = show(MONEY);
  expect(await screen.findAllByText('Моя прибыль')).toHaveLength(2);
  expect(text()).toContain('Моя прибыль1 596 ₽В прибыли: холсты 1 096 ₽ + дизайн 500 ₽');
  expect(text()).toContain('Клиент платит4 040 ₽Холсты2 840 ₽Разработка дизайна500 ₽Доставка700 ₽');
  expect(text()).toContain('Отдаю2 444 ₽Подрядчику за холсты1 744 ₽Подрядчику за доставку700 ₽');
  expect(text()).not.toContain('Заказ в минус');
});

it('заказ ниже себестоимости назван словами, а не только красной цифрой', async () => {
  const text = show({
    ...MONEY,
    profit: -170,
    parts: [
      { label: 'холсты', value: 130 },
      { label: 'скидка', value: -300 },
    ],
    notes: ['Исполнитель не назначен'],
  });
  expect(await screen.findByText(/Заказ в минус: отдадите на/)).toBeInTheDocument();
  expect(text()).toContain('холсты 130 ₽ − скидка 300 ₽');
  expect(text()).toContain('Исполнитель не назначен');
});

it('не владельцу и по заказу с площадки расчёт не запрашиваем', () => {
  show(MONEY, { isMarketplacePrint: true });
  auth.role = 'ORDER_MANAGER';
  show(MONEY);
  expect(ordersApi.money).not.toHaveBeenCalled();
});
