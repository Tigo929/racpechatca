import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { eyesLayoutsApi, type EyesLayout } from '../../api/eyesLayouts';
import type { ItemTshirt } from '../../types/index';
import { EyesLayoutsBlock } from './EyesLayoutsBlock';

vi.mock('../../api/eyesLayouts', () => ({ eyesLayoutsApi: { list: vi.fn() } }));

const item = (id: string, marketplaceArticle: string | null) =>
  ({
    id,
    marketplaceArticle,
    color: 'Чёрный',
    size: 'M',
    quantity: 1,
    printLocation: 'BACK',
  }) as ItemTshirt;

function show(items: ItemTshirt[], layouts: Partial<EyesLayout>[] = []) {
  vi.mocked(eyesLayoutsApi.list).mockResolvedValue(layouts as EyesLayout[]);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <EyesLayoutsBlock
        orderId="o1"
        orderNumber="20261222-270"
        displayNumber="111"
        tshirtItems={items}
      />
    </QueryClientProvider>,
  );
}

beforeEach(() => vi.clearAllMocks());

it('у заказа «Глаза» сразу стоит кнопка «Создать макет» на каждую футболку', async () => {
  show([item('a', 'eyes-black-M'), item('b', 'eyes-black-L'), item('c', 'papa-black-M')]);
  expect(await screen.findAllByRole('button', { name: 'Создать макет' })).toHaveLength(2);
});

it('готовый макет виден по имени и дате, новый под ту же футболку не навязывается', async () => {
  show(
    [item('a', 'eyes-black-M')],
    [{ id: 'l1', itemId: 'a', photoFile: null, state: { name: { text: 'Olga' }, date: { text: '05.09.2026' } } }],
  );
  expect(await screen.findByText('Olga · 05.09.2026')).toBeInTheDocument();
  expect(screen.getByText(/нет фото/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Создать макет' })).toBeNull();
});

it('у обычной футболки — только неброская кнопка', async () => {
  show([item('a', null)]);
  expect(await screen.findByRole('button', { name: /Собрать макет «Глаза»/ })).toBeInTheDocument();
  expect(screen.queryByText('Макет «Глаза»')).toBeNull();
});
