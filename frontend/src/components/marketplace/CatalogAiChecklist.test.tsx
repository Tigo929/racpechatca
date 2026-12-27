import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CatalogTab } from './CatalogTab';
import {
  ozonProductCatalogApi,
  type OzonCardAiCheck,
  type OzonCatalogProduct,
} from '../../api/ozonProductCatalog';
import { aiProgress, applyAiCheck, aiCheckMap } from './ai-checklist';

/**
 * Чек-лист «карточка обработана ИИ» в «Моих товарах».
 *
 * Проверяем то, ради чего его просили: видно, сколько карточек осталось,
 * отбор «Не обработаны ИИ» показывает только их, а галочка уходит на сервер
 * одной на весь принт — со всеми размерами и цветами.
 */

vi.mock('../../api/ozonProductCatalog', async () => {
  const actual = await vi.importActual<typeof import('../../api/ozonProductCatalog')>(
    '../../api/ozonProductCatalog',
  );
  return {
    ...actual,
    ozonProductCatalogApi: {
      list: vi.fn(),
      contentRating: vi.fn(),
      actions: vi.fn(),
      aiChecks: vi.fn(),
      setAiCheck: vi.fn(),
      photoMarks: vi.fn(),
      setPhotoMarks: vi.fn(),
    },
  };
});
vi.mock('./StockHistoryBlock', () => ({ StockHistoryBlock: () => null }));
vi.mock('./EconomicsSettings', () => ({ EconomicsSettings: () => null }));
vi.mock('./PrintCardModal', () => ({ PrintCardModal: () => null }));
vi.mock('./BulkStockModal', () => ({ BulkStockModal: () => null }));
vi.mock('./ProductDetailModal', () => ({ ProductDetailModal: () => null }));
vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), dismiss: vi.fn() }),
}));

const ACCOUNT = 'acc-ai-checklist';

function product(offerId: string, over: Partial<OzonCatalogProduct> = {}): OzonCatalogProduct {
  return {
    offerId,
    productId: Math.floor(Math.random() * 1e9),
    sku: null,
    name: `Футболка ${offerId}`,
    primaryImage: null,
    images: [],
    price: 2750,
    oldPrice: 5000,
    minPrice: 2750,
    archived: false,
    statusName: 'Продаётся',
    moderateStatus: null,
    statusDescription: null,
    hasPrice: true,
    hasStock: true,
    stockPresent: 500,
    stockReserved: 0,
    commissionPercent: null,
    orderedUnits30d: 0,
    revenue30d: 0,
    modelId: null,
    modelCount: null,
    barcodes: [],
    ...over,
  };
}

const PRODUCTS = [
  product('pantera-5-black-M'),
  product('pantera-5-white-L'),
  product('mem-1-black-S'),
  product('old-1-M', { archived: true }),
];

function renderTab() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CatalogTab accountId={ACCOUNT} />
    </QueryClientProvider>,
  );
}

const api = vi.mocked(ozonProductCatalogApi);

beforeEach(() => {
  localStorage.clear();
  // Отбор «Моих товаров» хранится в sessionStorage — между тестами его чистим.
  sessionStorage.clear();
  vi.clearAllMocks();
  api.list.mockResolvedValue(PRODUCTS);
  api.contentRating.mockResolvedValue({});
  api.actions.mockResolvedValue([]);
  api.photoMarks.mockResolvedValue([
    { offerId: 'pantera-5-black-M', markedAt: '2026-12-28T00:00:00.000Z' },
  ]);
  api.setPhotoMarks.mockResolvedValue({ count: 1 });
  // Сервер помнит отметки: после сохранения экран перечитывает список,
  // и ответ должен совпадать с тем, что уже сохранили.
  let stored: OzonCardAiCheck[] = [{ code: 'mem-1', checkedAt: '2026-12-22T09:00:00.000Z' }];
  api.aiChecks.mockImplementation(() => Promise.resolve(stored));
  api.setAiCheck.mockImplementation((_acc, code, done) => {
    stored = applyAiCheck(stored, code, done, new Date('2026-12-22T10:00:00Z'));
    return Promise.resolve({ code, done, checkedAt: done ? '2026-12-22T10:00:00.000Z' : null });
  });
});

describe('чек-лист «обработано ИИ» в «Моих товарах»', () => {
  it('считает карточки, а не размеры, и не считает архив', async () => {
    renderTab();
    expect(await screen.findByText(/1 из 2/)).toBeTruthy();
  });

  it('отбор «Не обработаны ИИ» оставляет только необработанные карточки', async () => {
    renderTab();
    await screen.findByText('mem-1');
    fireEvent.click(screen.getByRole('button', { name: 'Не обработаны ИИ' }));

    expect(screen.getByText('pantera-5')).toBeTruthy();
    expect(screen.queryByText('mem-1')).toBeNull();
  });

  it('в этом отборе отмеченная карточка сразу уходит из списка', async () => {
    renderTab();
    await screen.findByText('mem-1');
    fireEvent.click(screen.getByRole('button', { name: 'Не обработаны ИИ' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Карточка pantera-5 обработана ИИ' }));

    await waitFor(() => expect(screen.queryByText('pantera-5')).toBeNull());
    expect(await screen.findByText('Под фильтр ничего не подошло.')).toBeTruthy();
  });

  it('галочка уходит на сервер одной на карточку и сразу видна', async () => {
    renderTab();
    const box = await screen.findByRole('checkbox', { name: 'Карточка pantera-5 обработана ИИ' });
    expect((box as HTMLInputElement).checked).toBe(false);

    fireEvent.click(box);

    await waitFor(() => expect(api.setAiCheck).toHaveBeenCalledWith(ACCOUNT, 'pantera-5', true));
    expect(api.setAiCheck).toHaveBeenCalledTimes(1);
    await waitFor(() => expect((box as HTMLInputElement).checked).toBe(true));
  });

  it('у обработанной карточки видна дата, галочку можно снять', async () => {
    renderTab();
    const box = await screen.findByRole('checkbox', { name: 'Карточка mem-1 обработана ИИ' });
    const label = box.closest('label')!;
    expect(within(label).getByText(/обработано 22\.12/)).toBeTruthy();

    fireEvent.click(box);
    await waitFor(() => expect(api.setAiCheck).toHaveBeenCalledWith(ACCOUNT, 'mem-1', false));
  });
});

describe('отметка «главное фото заменено»', () => {
  it('видна отдельно по цветам', async () => {
    renderTab();
    expect(await screen.findByRole('button', { name: 'Главное фото pantera-5, чёрная: заменено' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Главное фото pantera-5, белая: старое' })).toBeTruthy();
  });

  it('карточка с одним незаменённым цветом остаётся в «не заменено»', async () => {
    renderTab();
    await screen.findByRole('button', { name: 'Главное фото pantera-5, чёрная: заменено' });
    fireEvent.click(screen.getByRole('button', { name: 'Главное фото не заменено' }));
    expect(screen.getByText('pantera-5')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Главное фото заменено' }));
    expect(screen.queryByText('pantera-5')).toBeNull();
  });

  it('щелчок отмечает все размеры цвета', async () => {
    renderTab();
    fireEvent.click(await screen.findByRole('button', { name: 'Главное фото pantera-5, белая: старое' }));
    await waitFor(() =>
      expect(api.setPhotoMarks).toHaveBeenCalledWith(ACCOUNT, ['pantera-5-white-L'], true),
    );
  });
});

describe('расчёты чек-листа', () => {
  it('повторная галочка не дублирует отметку, снятие убирает её', () => {
    const start: OzonCardAiCheck[] = [{ code: 'a', checkedAt: '2026-12-22T09:00:00.000Z' }];
    expect(applyAiCheck(start, 'a', true)).toBe(start);
    expect(applyAiCheck(start, 'a', false)).toEqual([]);
    expect(applyAiCheck(start, 'b', true, new Date('2026-12-22T10:00:00Z'))).toEqual([
      ...start,
      { code: 'b', checkedAt: '2026-12-22T10:00:00.000Z' },
    ]);
  });

  it('прогресс по живым карточкам', () => {
    expect(aiProgress(PRODUCTS, aiCheckMap([{ code: 'pantera-5', checkedAt: 'x' }]))).toEqual({
      done: 1,
      total: 2,
    });
  });
});
