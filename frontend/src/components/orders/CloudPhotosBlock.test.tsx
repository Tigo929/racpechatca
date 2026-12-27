import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudPhotosBlock } from './CloudPhotosBlock';
import { cloudLink, cloudPhotos } from '../../utils/cloud-photos';
import type { OrderPhoto } from '../../types/index';

const api = vi.hoisted(() => ({ countCloudPhotos: vi.fn() }));
vi.mock('../../api/orders', () => ({ ordersApi: api }));

const URL = 'https://disk.yandex.ru/d/abc';
const LINK = `💬 Клиент просит: Фото в облаке: ${URL}`;
const COUNTED = `${LINK}\n📂 Фото по ссылке: 107 шт (Яндекс.Диск)`;

function show(over: Partial<OrderPhoto>, quantity = 107) {
  const order = {
    id: 'o1',
    status: 'LEAD',
    productCategory: 'PHOTO',
    note: COUNTED,
    items: [{ id: 'i1', quantity }],
    ...over,
  } as OrderPhoto;
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <CloudPhotosBlock order={order} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  api.countCloudPhotos.mockReset();
  api.countCloudPhotos.mockResolvedValue({
    status: 'ok',
    photos: 107,
    applied: true,
  });
});

describe('фото по ссылке в карточке', () => {
  it('число и ссылка на виду, лишней кнопки нет', () => {
    show({});
    expect(screen.getByText(/107 шт \(Яндекс\.Диск\)/)).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'Открыть папку' }).getAttribute('href'),
    ).toBe(URL);
    expect(screen.queryByRole('button', { name: /Вписать/ })).toBeNull();
  });

  it('в папке и в заказе разное число — предлагает вписать', async () => {
    show({}, 100);
    expect(screen.getByText(/в заказе 100 шт/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Вписать 107 шт' }));
    await waitFor(() =>
      expect(api.countCloudPhotos).toHaveBeenCalledWith('o1', true),
    );
  });

  it('ещё не считали — кнопка «Посчитать» без замены', async () => {
    show({ note: LINK });
    fireEvent.click(screen.getByRole('button', { name: 'Посчитать' }));
    await waitFor(() =>
      expect(api.countCloudPhotos).toHaveBeenCalledWith('o1', false),
    );
  });

  it('несколько позиций — само не решает, куда вписать', () => {
    show({
      items: [
        { id: 'i1', quantity: 50 },
        { id: 'i2', quantity: 20 },
      ] as OrderPhoto['items'],
    });
    expect(screen.queryByRole('button', { name: /Вписать/ })).toBeNull();
  });

  it('отправленный заказ не пересчитываем, ссылка остаётся', () => {
    show({ status: 'SENT' }, 100);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(screen.getByRole('link', { name: 'Открыть папку' })).toBeTruthy();
  });

  it('без ссылки и у других товаров блока нет', () => {
    expect(show({ note: 'Имя: А' }).container.innerHTML).toBe('');
    expect(show({ productCategory: 'CANVAS' }).container.innerHTML).toBe('');
  });
});

describe('разбор примечания', () => {
  it('ссылка — только на известное облако', () => {
    expect(cloudLink(LINK)).toBe(URL);
    expect(cloudLink('https://disk.yandex.ru.evil.ru/d/1')).toBeNull();
    expect(cloudLink('Страница: https://raspechatkaa.ru/7-5x10')).toBeNull();
  });

  it('причина вместо числа', () => {
    expect(
      cloudPhotos({
        productCategory: 'PHOTO',
        note: `${LINK}\n📂 Фото по ссылке: не посчитаны — папка не открывается`,
      }),
    ).toMatchObject({ photos: null, text: 'не посчитаны — папка не открывается' });
  });
});
