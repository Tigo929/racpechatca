import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { eyesLayoutsApi, type EyesLayout } from '../../api/eyesLayouts';
import { ordersApi } from '../../api/orders';
import type { ItemTshirt } from '../../types/index';
import { LayoutsBlock } from './LayoutsBlock';

vi.mock('../../api/orders', () => ({
  ordersApi: { updateTshirtItem: vi.fn() },
}));

vi.mock('../../api/eyesLayouts', () => ({
  eyesLayoutsApi: {
    list: vi.fn(),
    create: vi.fn(),
    askOverview: vi.fn(() => new Promise(() => undefined)),
  },
}));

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
      <LayoutsBlock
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
  show([
    item('a', 'eyes-black-M'),
    item('b', 'eyes-black-L'),
    item('c', 'JDM-1-1-black-M'),
  ]);
  expect(
    await screen.findAllByRole('button', { name: 'Создать макет' }),
  ).toHaveLength(2);
});

it('готовый макет виден по имени и дате, новый под ту же футболку не навязывается', async () => {
  show(
    [item('a', 'eyes-black-M')],
    [
      {
        id: 'l1',
        kind: 'eyes',
        itemId: 'a',
        photoFile: null,
        state: { name: { text: 'Olga' }, date: { text: '05.09.2026' } },
      },
    ],
  );
  expect(await screen.findByText('Olga · 05.09.2026')).toBeInTheDocument();
  // Имя и дата внесены, фото и фразу ещё ждём.
  expect(
    screen.getAllByRole('listitem').map((li) => li.textContent),
  ).toEqual(['Фото глаз нужно', 'Фраза нужно', 'Имя есть', 'Дата есть']);
  expect(screen.queryByRole('button', { name: 'Создать макет' })).toBeNull();
});

it('обычная футболка: выбрали «Глаза» — шаблон и спина ушли в заказ', async () => {
  vi.mocked(ordersApi.updateTshirtItem).mockReturnValue(
    new Promise(() => undefined),
  );
  show([item('a', null)]);
  fireEvent.change(await screen.findByLabelText('Шаблон: Чёрный M(48)'), {
    target: { value: 'eyes' },
  });
  await waitFor(() =>
    expect(ordersApi.updateTshirtItem).toHaveBeenCalledWith('a', {
      template: 'eyes',
      printLocation: 'BACK',
    }),
  );
});

it('обычная футболка с шаблоном: видно, что нужно, и можно создать макет', async () => {
  show([{ ...item('a', null), template: 'eyes' }]);
  expect(await screen.findByText('Макет «Глаза»')).toBeInTheDocument();
  expect(screen.getAllByRole('listitem')).toHaveLength(4);
  expect(
    screen.getByRole('button', { name: 'Создать макет' }),
  ).toBeInTheDocument();
});

const choose = async (value: string) =>
  fireEvent.change(await screen.findByLabelText('Шаблон: Чёрный M(48)'), {
    target: { value },
  });

it('заказ с площадки: шаблон стоит по артикулу, его можно сменить', async () => {
  vi.mocked(ordersApi.updateTshirtItem).mockReturnValue(
    new Promise(() => undefined),
  );
  show([item('a', 'eyes-black-M')]);
  expect(await screen.findByLabelText('Шаблон: Чёрный M(48)')).toHaveValue(
    'eyes',
  );
  await choose('papa-ru');
  await waitFor(() =>
    expect(ordersApi.updateTshirtItem).toHaveBeenCalledWith('a', {
      template: 'papa-ru',
      printLocation: 'FRONT',
    }),
  );
});

it('вернули шаблон из артикула — ручной выбор снят, сторона прежняя', async () => {
  vi.mocked(ordersApi.updateTshirtItem).mockReturnValue(
    new Promise(() => undefined),
  );
  show([{ ...item('a', 'eyes-black-M'), template: 'papa-ru' }]);
  await choose('eyes');
  await waitFor(() =>
    expect(ordersApi.updateTshirtItem).toHaveBeenCalledWith('a', {
      template: null,
      printLocation: 'BACK',
    }),
  );
});

it('купили «Глаза», выбрали «Папу»: прежний макет с глаз убран, новый — с начала', async () => {
  show(
    [{ ...item('a', 'eyes-black-M'), template: 'papa-en' }],
    [{ id: 'l1', kind: 'eyes', itemId: 'a', photoFile: null, state: {} }],
  );
  expect(await screen.findByText('Макет «Папа»')).toBeInTheDocument();
  expect(screen.queryByText('Макет «Глаза»')).toBeNull();
  expect(
    screen.getByRole('button', { name: 'Создать макет' }),
  ).toBeInTheDocument();
  expect(eyesLayoutsApi.askOverview).toHaveBeenCalledWith('o1', 'papa');
  expect(eyesLayoutsApi.askOverview).not.toHaveBeenCalledWith('o1', 'eyes');
});

it('купили «Глаза», а нужен свой принт — просим фото клиента', async () => {
  show([{ ...item('a', 'eyes-black-M'), template: 'custom' }]);
  expect(await screen.findByText('Принт клиента')).toBeInTheDocument();
  expect(screen.queryByText('Макет «Глаза»')).toBeNull();
});

it('купили кастом, выбрали «Глаза»: макет собирают в редакторе', async () => {
  show([{ ...item('a', 'customer-black-1-M'), template: 'eyes' }]);
  expect(await screen.findByText('Макет «Глаза»')).toBeInTheDocument();
  expect(screen.queryByText('Принт клиента')).toBeNull();
});

it('у обычной футболки без шаблона большого блока нет', async () => {
  show([item('a', null)]);
  expect(
    await screen.findByRole('button', { name: /Собрать макет «Папа»/ }),
  ).toBeInTheDocument();
  expect(screen.queryByText('Макет «Глаза»')).toBeNull();
});

it('«Папа» узнаётся на обоих алфавитах, лишних кнопок рядом нет', async () => {
  show([item('a', 'papa-black-L'), item('b', 'ПАПА-black-XL')]);
  expect(await screen.findByText('Макет «Папа»')).toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: 'Создать макет' })).toHaveLength(
    2,
  );
  expect(screen.queryByRole('button', { name: /Глаза/ })).toBeNull();
});

it('макеты разных дизайнов стоят в своих блоках, у «Папы» видно, скольких фото нет', async () => {
  const photo = {
    photoId: 'p1',
    width: 100,
    height: 100,
    scale: 3,
    x: 0,
    y: 0,
  };
  show(
    [item('a', 'papa-black-L'), item('b', 'eyes-black-M')],
    [
      {
        id: 'l1',
        kind: 'papa',
        itemId: 'a',
        state: { word: 'en', letters: [photo] },
      },
    ],
  );
  expect(await screen.findByText('PAPA')).toBeInTheDocument();
  expect(screen.getAllByText(/^Фото \d$/)).toHaveLength(4);
  // «Глаза» ещё ждут своего макета.
  expect(screen.getAllByRole('button', { name: 'Создать макет' })).toHaveLength(
    1,
  );
});

it('кастом: клиента просят прислать своё фото', async () => {
  show([item('a', 'customer-black-1-M')]);
  expect(await screen.findByText('Принт клиента')).toBeInTheDocument();
  expect(eyesLayoutsApi.askOverview).toHaveBeenCalledWith('o1', 'custom');
});

it('у «Глаз» блока кастома нет', async () => {
  show([item('a', 'eyes-black-M')]);
  expect(await screen.findByText('Макет «Глаза»')).toBeInTheDocument();
  expect(screen.queryByText('Принт клиента')).toBeNull();
});

it('новый макет создаётся нужного вида и под свою футболку', async () => {
  vi.mocked(eyesLayoutsApi.create).mockReturnValue(
    new Promise(() => undefined),
  );
  show([item('a', 'ПАПА-black-XL')]);
  fireEvent.click(await screen.findByRole('button', { name: 'Создать макет' }));
  await waitFor(() =>
    expect(eyesLayoutsApi.create).toHaveBeenCalledWith('o1', 'papa', 'a'),
  );
});
