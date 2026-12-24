import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OrdersTab } from './OrdersTab';
import { ozonOrdersApi, type OzonOrder } from '../../api/ozonOrders';

/**
 * Разбор заказов Ozon подряд, не закрывая карточку.
 *
 * Обещание одно: закончил с заказом — открыт следующий. Завёл в CRM, сменил
 * статус, отдал исполнителю — искать место в списке заново не приходится,
 * даже если заказ из-под фильтра уже ушёл.
 */

vi.mock('../../api/ozonOrders', async () => {
  const actual = await vi.importActual<typeof import('../../api/ozonOrders')>(
    '../../api/ozonOrders',
  );
  return {
    ...actual,
    ozonOrdersApi: { list: vi.fn(), crmOrder: vi.fn(), createCrmOrder: vi.fn() },
  };
});
// Карточку подменяем: здесь важен сигнал «статус сменили», а не её содержимое.
vi.mock('../orders/OrderDetail', () => ({
  OrderDetail: ({
    orderId,
    onStatusDone,
  }: {
    orderId: string;
    onStatusDone?: () => void;
  }) => (
    <div>
      <span>карточка {orderId}</span>
      <button onClick={onStatusDone}>Передан в производство</button>
    </div>
  ),
}));
vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));

type Crm = NonNullable<OzonOrder['crm']>;

/** Что сейчас «на сервере»: заведение и смена статуса правят его. */
let server: { posting: string; crm: Pick<Crm, 'id' | 'status'> | null }[] = [];

const toOrder = (
  { posting, crm }: (typeof server)[number],
  index: number,
): OzonOrder =>
  ({
    postingNumber: posting,
    orderNumber: posting,
    status: 'awaiting_packaging',
    statusLabel: 'Ожидает сборки',
    group: 'to_ship',
    createdAt: `2026-12-24T1${index}:00:00.000Z`,
    shipmentDate: null,
    shipmentOverdue: false,
    deliveringDate: null,
    trackingNumber: null,
    deliveryMethod: null,
    warehouse: null,
    cancelReason: null,
    items: [
      { offerId: 'papa-black-M', name: '', sku: '1', quantity: 1, price: 1 },
    ],
    total: 0,
    payout: 0,
    crm: crm && { numberOrder: crm.id, approvalStatus: null, ...crm },
  }) as unknown as OzonOrder;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(ozonOrdersApi.list).mockImplementation(async () => ({
    orders: server.map(toOrder),
    hasNext: false,
    stale: false,
    refreshedAt: '2026-12-24T10:00:00.000Z',
    hiddenByCatalog: 0,
  }));
  vi.mocked(ozonOrdersApi.crmOrder).mockImplementation(async (_acc, posting) => {
    const crm = server.find((o) => o.posting === posting)?.crm;
    return crm
      ? { id: crm.id, numberOrder: crm.id, marketplaceOrderNumber: posting }
      : null;
  });
  vi.mocked(ozonOrdersApi.createCrmOrder).mockImplementation(
    async (_acc, posting) => {
      const id = `crm-${posting}`;
      server = server.map((o) =>
        o.posting === posting ? { ...o, crm: { id, status: 'NEW' } } : o,
      );
      return { orderId: id, created: true };
    },
  );
});

async function openTab(first: string) {
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <OrdersTab accountId="acc" />
    </QueryClientProvider>,
  );
  return async (stage?: RegExp) => {
    await screen.findAllByText(first);
    if (stage) fireEvent.click(screen.getByRole('button', { name: stage }));
    // Строка есть и в таблице, и в карточках для телефона.
    fireEvent.click(screen.getAllByText(first)[0]);
  };
}

const title = (posting: string) =>
  screen.findByRole('heading', { name: `Заказ Ozon ${posting}` });
const create = async () =>
  fireEvent.click(await screen.findByRole('button', { name: 'Завести в CRM' }));

describe('следующий заказ открывается сам', () => {
  it('завёл заказ — открыт следующий', async () => {
    server = ['A-1', 'B-1', 'C-1'].map((posting) => ({ posting, crm: null }));
    await (await openTab('A-1'))();
    await title('A-1');
    await create();
    await title('B-1');
    await create();
    await title('C-1');
    expect(
      vi.mocked(ozonOrdersApi.createCrmOrder).mock.calls.map((c) => c[1]),
    ).toEqual(['A-1', 'B-1']);
  });

  it('под фильтром «Не заведён» идёт так же, хотя заказ из него уходит', async () => {
    server = [
      { posting: 'A-1', crm: null },
      { posting: 'X-1', crm: { id: 'x', status: 'NEW' } },
      { posting: 'B-1', crm: null },
      { posting: 'C-1', crm: null },
    ];
    await (await openTab('A-1'))(/^Не заведён/);
    await title('A-1');
    await create();
    // Чужой этап пропущен: идём по тому списку, который на экране.
    await title('B-1');
    await screen.findByText('1 из 2');
    await create();
    await title('C-1');
  });

  it('ссылка на переписку не переезжает в следующий заказ', async () => {
    server = ['A-1', 'B-1'].map((posting) => ({ posting, crm: null }));
    await (await openTab('A-1'))();
    fireEvent.change(await screen.findByLabelText(/Ссылка на переписку/), {
      target: { value: 'https://seller.ozon.ru/app/chat/42' },
    });
    await create();
    await title('B-1');
    expect(await screen.findByLabelText(/Ссылка на переписку/)).toHaveValue('');
  });

  it('сменил статус — открыт следующий', async () => {
    server = ['A-1', 'B-1'].map((posting) => ({
      posting,
      crm: { id: `crm-${posting}`, status: 'NEW' as const },
    }));
    await (await openTab('A-1'))();
    await screen.findByText('карточка crm-A-1');
    fireEvent.click(
      screen.getByRole('button', { name: 'Передан в производство' }),
    );
    await screen.findByText('карточка crm-B-1');
  });

  it('последний в списке остаётся открытым', async () => {
    server = ['A-1', 'B-1'].map((posting) => ({ posting, crm: null }));
    await (await openTab('B-1'))();
    await title('B-1');
    await create();
    // Завели — на месте формы встала карточка этого же заказа.
    await screen.findByText('карточка crm-B-1');
    await title('B-1');
  });

  it('ошибка заведения с заказа не уводит', async () => {
    server = ['A-1', 'B-1'].map((posting) => ({ posting, crm: null }));
    vi.mocked(ozonOrdersApi.createCrmOrder).mockRejectedValue(new Error('нет'));
    await (await openTab('A-1'))();
    await create();
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Завести в CRM' }),
      ).toBeEnabled(),
    );
    await title('A-1');
  });
});
