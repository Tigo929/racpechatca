import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Boxes, RefreshCw, Search, Sparkles } from 'lucide-react';
import {
  baseCodeOf, colorCodeOf, ozonProductCatalogApi, sizeOf,
  type OzonCardAiCheck, type OzonCatalogProduct, type OzonContentRating, type OzonMainPhotoMark,
} from '../../api/ozonProductCatalog';
import { getErrorMessage } from '../../utils/get-error-message';
import { aiCheckMap, aiProgress, applyAiCheck, checkedAtLabel } from './ai-checklist';
import { applyPhotoMarks, colorLabel, photoDone, photoProgress, photoStates } from './main-photo-marks';
import { FilterChip } from '../ui/FilterChip';
import { ProductDetailModal } from './ProductDetailModal';
import { PrintCardModal } from './PrintCardModal';
import { BulkStockModal } from './BulkStockModal';
import { StockHistoryBlock } from './StockHistoryBlock';
import { EconomicsSettings } from './EconomicsSettings';
import { usePersistentState } from '../../hooks/usePersistentState';

/**
 * «Мои товары» — то, что уже заведено в кабинете Ozon.
 *
 * Товары сгруппированы по коду принта (артикул без размера), потому что
 * работают с ними именно так: цену и остаток меняют сразу всему принту, а не
 * отдельному размеру. Внутри группы — размеры.
 */

const money = (v: number) => `${Math.round(v).toLocaleString('ru-RU')} ₽`;

type StatusFilter = 'all' | 'selling' | 'no_stock' | 'improve' | 'archived' | 'ai_todo' | 'ai_done' | 'photo_todo' | 'photo_done';

const FILTERS: { key: StatusFilter; label: string }[] = [
  { key: 'all', label: 'Все' },
  { key: 'selling', label: 'Продаются' },
  { key: 'no_stock', label: 'Без остатка' },
  { key: 'improve', label: 'Можно улучшить' },
  { key: 'archived', label: 'В архиве' },
  { key: 'ai_todo', label: 'Не обработаны ИИ' },
  { key: 'ai_done', label: 'Обработаны ИИ' },
  { key: 'photo_todo', label: 'Главное фото не заменено' },
  { key: 'photo_done', label: 'Главное фото заменено' },
];

function matchesFilter(p: OzonCatalogProduct, f: StatusFilter): boolean {
  if (f === 'all') return true;
  if (f === 'archived') return p.archived;
  if (f === 'no_stock') return !p.archived && p.stockPresent === 0;
  // Рейтинг и отметка ИИ проверяются на уровне группы — здесь пропускаем всё живое.
  if (f === 'improve' || f.startsWith('ai_') || f.startsWith('photo_')) return !p.archived;
  return !p.archived && p.stockPresent > 0;
}

/**
 * Цвета внутри родовой группы. У старых товаров цвета в артикуле нет —
 * тогда список пустой, и в шапке остаётся число размеров.
 */
function colorsOf(items: OzonCatalogProduct[]): string[] {
  const set = new Set<string>();
  for (const p of items) {
    const c = colorCodeOf(p.offerId);
    if (c) set.add(c);
  }
  return [...set].sort();
}

/** Худший рейтинг в группе: тянет вниз тот цвет, что заполнен хуже всех. */
function ratingOf(
  items: OzonCatalogProduct[],
  ratings: Record<string, OzonContentRating>,
): number | null {
  const values = items
    .map((product) =>
      product.sku ? ratings[product.sku]?.rating : undefined,
    )
    .filter((rating): rating is number => typeof rating === 'number');
  return values.length ? Math.min(...values) : null;
}

export function CatalogTab({ accountId }: { accountId: string }) {
  // Поиск и отбор держатся: между «Моими товарами» и «Созданием» ходят
  // постоянно, и каждый раз набирать артикул заново — лишняя работа.
  const [query, setQuery] = usePersistentState(`ozon-catalog-search-${accountId}`, '');
  const [filter, setFilter] = usePersistentState<StatusFilter>(
    `ozon-catalog-filter-${accountId}`,
    'all',
  );
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkStockOpen, setBulkStockOpen] = useState(false);
  const [opened, setOpened] = useState<OzonCatalogProduct | null>(null);
  // Открытая карточка принта: размеры показываем только внутри неё.
  const [openedCard, setOpenedCard] = useState<string | null>(null);

  const { data: products = [], isLoading, isFetching, refetch } = useQuery({
    queryKey: ['ozon-catalog', accountId],
    queryFn: () => ozonProductCatalogApi.list(accountId),
    staleTime: 60_000,
  });

  /*
   * Контент-рейтинг Ozon — то, что в кабинете WB называется «можно
   * улучшить». Запрос тяжёлый (партии по сотне SKU), поэтому идёт отдельно
   * от списка: товары показываются сразу, рейтинг подтягивается следом.
   */
  const { data: ratings = {} } = useQuery({
    queryKey: ['ozon-content-rating', accountId],
    queryFn: () => ozonProductCatalogApi.contentRating(accountId),
    staleTime: 600_000,
  });

  const { data: actions = [] } = useQuery({
    queryKey: ['ozon-actions', accountId],
    queryFn: () => ozonProductCatalogApi.actions(accountId),
    staleTime: 300_000,
  });

  /*
   * Чек-лист «обработано ИИ»: отметки живут в нашей базе, в Ozon за ними
   * не ходим, поэтому список приходит быстро и отдельно от каталога.
   */
  const queryClient = useQueryClient();
  const aiKey = ['ozon-ai-checks', accountId];
  const { data: aiList = [] } = useQuery({
    queryKey: aiKey,
    queryFn: () => ozonProductCatalogApi.aiChecks(accountId),
    staleTime: 60_000,
  });
  const aiChecks = useMemo(() => aiCheckMap(aiList), [aiList]);
  const progress = useMemo(() => aiProgress(products, aiChecks), [products, aiChecks]);

  const aiMutation = useMutation({
    mutationFn: ({ code, done }: { code: string; done: boolean }) =>
      ozonProductCatalogApi.setAiCheck(accountId, code, done),
    // Галочка встаёт сразу: ждать ответа сервера на каждой из сотни карточек
    // — значит щёлкать и смотреть на неотмеченную строку.
    onMutate: async ({ code, done }) => {
      await queryClient.cancelQueries({ queryKey: aiKey });
      const previous = queryClient.getQueryData<OzonCardAiCheck[]>(aiKey);
      queryClient.setQueryData<OzonCardAiCheck[]>(aiKey, (old = []) =>
        applyAiCheck(old, code, done),
      );
      return { previous };
    },
    onError: (e, _vars, context) => {
      queryClient.setQueryData(aiKey, context?.previous);
      toast.error(getErrorMessage(e, 'Не удалось сохранить отметку'));
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: aiKey }),
  });

  // Отметки «главное фото заменено»: по артикулам, а щелчок — по цвету.
  const photoKey = ['ozon-photo-marks', accountId];
  const { data: photoList } = useQuery({
    queryKey: photoKey,
    queryFn: () => ozonProductCatalogApi.photoMarks(accountId),
    staleTime: 60_000,
  });
  const photoMarks = useMemo(
    () => new Set((photoList ?? []).map((m) => m.offerId)),
    [photoList],
  );
  const photoTotals = useMemo(() => photoProgress(products, photoMarks), [products, photoMarks]);
  const photoMutation = useMutation({
    mutationFn: ({ offerIds, done }: { offerIds: string[]; done: boolean }) =>
      ozonProductCatalogApi.setPhotoMarks(accountId, offerIds, done),
    onMutate: async ({ offerIds, done }) => {
      await queryClient.cancelQueries({ queryKey: photoKey });
      const previous = queryClient.getQueryData<OzonMainPhotoMark[]>(photoKey);
      queryClient.setQueryData<OzonMainPhotoMark[]>(photoKey, (old = []) =>
        applyPhotoMarks(old, offerIds, done),
      );
      return { previous };
    },
    onError: (e, _vars, context) => {
      queryClient.setQueryData(photoKey, context?.previous);
      toast.error(getErrorMessage(e, 'Не удалось сохранить отметку'));
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: photoKey }),
  });

  const toggleAi = (code: string) => {
    const done = !aiChecks.has(code);
    aiMutation.mutate({ code, done });
    // В отборе «Не обработаны» отмеченная строка сразу уходит из списка —
    // даём вернуть её, если галочка поставлена не туда.
    if (done && filter === 'ai_todo') {
      toast.success(
        (t) => (
          <span className="text-sm">
            {code} отмечена
            <button
              onClick={() => {
                aiMutation.mutate({ code, done: false });
                toast.dismiss(t.id);
              }}
              className="ml-3 font-semibold text-amber-700 underline"
            >
              Вернуть
            </button>
          </span>
        ),
        { duration: 5000 },
      );
    }
  };

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = products.filter(
      (p) =>
        matchesFilter(p, filter) &&
        (!q || p.offerId.toLowerCase().includes(q) || p.name.toLowerCase().includes(q)),
    );
    const map = new Map<string, OzonCatalogProduct[]>();
    for (const p of filtered) {
      const code = baseCodeOf(p.offerId);
      map.set(code, [...(map.get(code) ?? []), p]);
    }
    const entries = [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    // Отметка ИИ стоит на карточке целиком — отбираем по группам.
    if (filter === 'ai_todo') return entries.filter(([code]) => !aiChecks.has(code));
    if (filter === 'ai_done') return entries.filter(([code]) => aiChecks.has(code));
    if (filter === 'photo_todo') return entries.filter(([, list]) => !photoDone(list, photoMarks));
    if (filter === 'photo_done') return entries.filter(([, list]) => photoDone(list, photoMarks));
    // «Можно улучшить» отбирается по группам, а не по отдельным товарам:
    // рейтинг живёт на карточке целиком, и показывать половину группы
    // бессмысленно — улучшать всё равно придётся всю.
    if (filter !== 'improve') return entries;
    return entries.filter(([, list]) => {
      const r = ratingOf(list, ratings);
      return r !== null && r < 100;
    });
  }, [products, query, filter, ratings, aiChecks, photoMarks]);

  /*
   * Товары открытой карточки берём из всего каталога, а не из отфильтрованных
   * групп. Иначе карточка теряла содержимое под собой: сохранил остаток при
   * фильтре «Без остатка» — группа выпала из выборки, items стали пустыми, и
   * окно падало на первом же обращении к товару.
   */
  const openedItems = useMemo(
    () => (openedCard ? products.filter((p) => baseCodeOf(p.offerId) === openedCard) : []),
    [products, openedCard],
  );

  /*
   * Выделение работает по тому, что сейчас на экране, а не по всему
   * кабинету. Это и безопаснее, и ожидаемо: человек отобрал «Без остатка»,
   * нажал галочку в шапке — и получил именно эти товары, а не все восемьдесят.
   */
  const visibleOfferIds = useMemo(
    () => groups.flatMap(([, items]) => items.map((i) => i.offerId)),
    [groups],
  );
  const allVisibleSelected =
    visibleOfferIds.length > 0 && visibleOfferIds.every((id) => selected.has(id));

  const toggleAllVisible = () =>
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of visibleOfferIds) {
        if (allVisibleSelected) next.delete(id);
        else next.add(id);
      }
      return next;
    });

  const toggleGroup = (items: OzonCatalogProduct[]) => {
    const allSelected = items.every((i) => selected.has(i.offerId));
    setSelected((prev) => {
      const next = new Set(prev);
      for (const i of items) {
        if (allSelected) next.delete(i.offerId);
        else next.add(i.offerId);
      }
      return next;
    });
  };

  const activeActions = actions.filter((a) => a.isParticipating);
  const availableActions = actions.filter((a) => !a.isParticipating && a.potentialProducts > 0);

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-xl border border-gray-200 bg-white p-3">
          <p className="text-[11px] text-gray-500">Товаров в кабинете</p>
          <p className="mt-0.5 text-lg font-semibold text-gray-900">{products.length}</p>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white p-3">
          <p className="text-[11px] text-gray-500">Заказано за 30 дней</p>
          <p className="mt-0.5 text-lg font-semibold text-gray-900">
            {products.reduce((s, p) => s + p.orderedUnits30d, 0)} шт.
          </p>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white p-3">
          <p className="text-[11px] text-gray-500">Выручка за 30 дней</p>
          <p className="mt-0.5 text-lg font-semibold text-gray-900">
            {money(products.reduce((s, p) => s + p.revenue30d, 0))}
          </p>
        </div>
        {/* Чек-лист ИИ: нажатие сразу показывает, что осталось. */}
        <button
          type="button"
          onClick={() => setFilter('ai_todo')}
          className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 text-left transition-colors hover:bg-emerald-50"
          title="Показать необработанные карточки"
        >
          <p className="flex items-center gap-1 text-[11px] text-emerald-800">
            <Sparkles size={12} aria-hidden="true" /> Обработано ИИ
          </p>
          <p className="mt-0.5 text-lg font-semibold text-gray-900">
            {progress.done} из {progress.total}
            <span className="ml-1 text-xs font-normal text-gray-500">карточек</span>
          </p>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-emerald-100">
            <div
              className="h-full rounded-full bg-emerald-500"
              style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }}
            />
          </div>
        </button>
        <button
          type="button"
          onClick={() => setFilter('photo_todo')}
          className="rounded-xl border border-sky-200 bg-sky-50/60 p-3 text-left transition-colors hover:bg-sky-50"
          title="Показать карточки, где главное фото ещё старое"
        >
          <p className="text-[11px] text-sky-800">Главное фото заменено</p>
          <p className="mt-0.5 text-lg font-semibold text-gray-900">
            {photoTotals.done} из {photoTotals.total}
            <span className="ml-1 text-xs font-normal text-gray-500">карточек</span>
          </p>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-sky-100">
            <div
              className="h-full rounded-full bg-sky-500"
              style={{ width: `${photoTotals.total ? (photoTotals.done / photoTotals.total) * 100 : 0}%` }}
            />
          </div>
        </button>
      </div>

      {(activeActions.length > 0 || availableActions.length > 0) && (
        /* Свёрнуто: акции смотрят раз в неделю, а список товаров — каждый
           день, и держать справку выше работы значит листать мимо неё. */
        <details className="rounded-xl border border-gray-200 bg-white p-4">
          <summary className="cursor-pointer text-sm font-semibold text-gray-900">
            Акции Ozon
            <span className="ml-2 text-xs font-normal text-gray-500">
              участвуем в {activeActions.length}, подходим ещё под {availableActions.length}
            </span>
          </summary>
          <div className="mt-2 space-y-2">
            {activeActions.length === 0 && (
              <p className="text-xs text-gray-500">Сейчас товары не участвуют ни в одной акции.</p>
            )}
            {activeActions.map((a) => (
              <div key={a.id} className="flex items-baseline justify-between gap-2 text-xs">
                <span className="min-w-0 truncate text-gray-700">{a.title}</span>
                <span className="flex-shrink-0 text-emerald-700 font-medium">
                  участвует {a.participatingProducts} товар(ов)
                </span>
              </div>
            ))}
            {availableActions.slice(0, 5).map((a) => (
              <div key={a.id} className="flex items-baseline justify-between gap-2 text-xs">
                <span className="min-w-0 truncate text-gray-500">{a.title}</span>
                <span className="flex-shrink-0 text-gray-400">
                  подходит {a.potentialProducts} товар(ов)
                </span>
              </div>
            ))}
            <p className="text-[11px] text-gray-400 pt-1">
              Добавление товаров в акции — следующий шаг; сейчас видно только участие.
            </p>
          </div>
        </details>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" aria-hidden="true" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск по артикулу или названию"
            className="w-full rounded-lg border border-gray-200 pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-amber-500"
          />
        </div>
        {FILTERS.map((f) => (
          <FilterChip key={f.key} active={filter === f.key} onClick={() => setFilter(f.key)}>
            {f.label}
          </FilterChip>
        ))}
        <button
          onClick={() => void refetch()}
          disabled={isFetching}
          aria-label="Обновить"
          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-gray-400 hover:text-amber-600 hover:bg-amber-50 transition-colors"
        >
          <RefreshCw size={16} className={isFetching ? 'animate-spin' : ''} aria-hidden="true" />
        </button>
      </div>

      <StockHistoryBlock accountId={accountId} />

      {/* Массовые действия появляются только когда есть что делать:
          панель, висящая над пустым выбором, занимает место и путает. */}
      {selected.size > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5">
          <span className="text-sm text-amber-900">
            Выбрано: <span className="font-semibold">{selected.size}</span>
            <span className="ml-1 text-xs text-amber-700">
              {selected.size === visibleOfferIds.length
                ? '— всё, что в списке'
                : `из ${visibleOfferIds.length} в списке`}
            </span>
          </span>
          {!allVisibleSelected && visibleOfferIds.length > selected.size && (
            <button
              onClick={toggleAllVisible}
              className="rounded-lg px-2 py-1.5 text-xs font-medium text-amber-800 transition-colors hover:bg-amber-100"
            >
              Выделить всё ({visibleOfferIds.length})
            </button>
          )}
          <button
            onClick={() => setBulkStockOpen(true)}
            className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-amber-700"
          >
            Изменить остатки Ozon
          </button>
          <button
            onClick={() => setSelected(new Set())}
            className="rounded-lg px-2 py-1.5 text-xs text-amber-800 transition-colors hover:bg-amber-100"
          >
            Снять выделение
          </button>
        </div>
      )}

      {isLoading ? (
        <p className="text-sm text-gray-500">Загружаем каталог из Ozon…</p>
      ) : groups.length === 0 ? (
        <div className="bg-white rounded-2xl border border-dashed border-gray-300 p-8 text-center">
          <Boxes size={28} className="mx-auto text-gray-300" aria-hidden="true" />
          <p className="mt-3 text-sm text-gray-500">
            {products.length === 0
              ? 'В кабинете нет товаров.'
              : 'Под фильтр ничего не подошло.'}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white">
          {/* Таблица, а не карточки-плитки: по колонкам глаз сравнивает
              товары между собой, а в плитках приходится читать каждую. */}
          <table className="w-full min-w-[1120px] text-sm">
            <thead>
              <tr className="border-b border-gray-100 text-left text-[11px] uppercase tracking-wide text-gray-500">
                <th className="w-8 px-3 py-2">
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={toggleAllVisible}
                    className="h-4 w-4 accent-amber-600"
                    aria-label={
                      allVisibleSelected
                        ? 'Снять выделение со всех товаров на экране'
                        : 'Выделить все товары на экране'
                    }
                    title={
                      allVisibleSelected
                        ? 'Снять выделение'
                        : 'Выделить всё, что сейчас в списке'
                    }
                  />
                </th>
                <th className="px-3 py-2 font-medium">Товар</th>
                <th className="px-3 py-2 font-medium">ИИ</th>
                <th className="px-3 py-2 font-medium">Главное фото</th>
                <th className="px-3 py-2 font-medium">Остаток</th>
                <th className="px-3 py-2 font-medium">Размеры</th>
                <th className="px-3 py-2 font-medium">Цвета</th>
                <th className="px-3 py-2 font-medium">Баркоды</th>
                <th className="px-3 py-2 text-right font-medium">Цена</th>
                <th className="px-3 py-2 font-medium">Рейтинг</th>
                <th className="px-3 py-2 text-right font-medium">Продажи 30 дн.</th>
              </tr>
            </thead>
            <tbody>
              {groups.map(([code, items]) => {
                const first = items[0]!;
                const ordered = items.reduce((s, p) => s + p.orderedUnits30d, 0);
                const revenue = items.reduce((s, p) => s + p.revenue30d, 0);
                const stock = items.reduce((s, p) => s + p.stockPresent, 0);
                const sizes = items
                  .map((p) => sizeOf(p.offerId))
                  .filter((x): x is string => Boolean(x));
                const barcodes = items.flatMap((p) => p.barcodes);
                const prices = items.map((p) => p.price);
                const minPrice = Math.min(...prices);
                const maxPrice = Math.max(...prices);
                return (
                  <tr
                    key={code}
                    onClick={() => setOpenedCard(code)}
                    className="cursor-pointer border-b border-gray-50 last:border-0 hover:bg-amber-50/40"
                  >
                    <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={items.every((i) => selected.has(i.offerId))}
                        onChange={() => toggleGroup(items)}
                        className="h-4 w-4 accent-amber-600"
                        aria-label={`Выбрать все размеры ${code}`}
                      />
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-2.5">
                        {first.primaryImage && (
                          <img src={first.primaryImage} alt="" className="h-10 w-10 flex-shrink-0 rounded-lg bg-gray-100 object-cover" />
                        )}
                        <div className="min-w-0">
                          <p className="truncate text-xs text-gray-800">{first.name}</p>
                          <p className="truncate font-mono text-[11px] text-gray-400">{code}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                      {(() => {
                        const checkedAt = aiChecks.get(code);
                        return (
                          <label
                            className={`inline-flex cursor-pointer select-none items-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-1 text-xs ${
                              checkedAt
                                ? 'bg-emerald-50 font-medium text-emerald-700'
                                : 'text-gray-400 hover:bg-gray-50'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={Boolean(checkedAt)}
                              onChange={() => toggleAi(code)}
                              className="h-4 w-4 accent-emerald-600"
                              aria-label={`Карточка ${code} обработана ИИ`}
                            />
                            {checkedAt ? `обработано ${checkedAtLabel(checkedAt)}` : 'не обработано'}
                          </label>
                        );
                      })()}
                    </td>
                    <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                      <div className="flex flex-col items-start gap-1">
                        {photoStates(items, photoMarks).map((s) => {
                          const full = s.done === s.total;
                          const tone = full
                            ? 'bg-emerald-50 text-emerald-700'
                            : s.done > 0
                              ? 'bg-amber-50 text-amber-800'
                              : 'bg-gray-50 text-gray-500 hover:bg-gray-100';
                          const text = full
                            ? 'заменено'
                            : s.done > 0
                              ? `заменено ${s.done} из ${s.total}`
                              : 'старое';
                          return (
                            <button
                              key={s.color}
                              type="button"
                              aria-pressed={full}
                              aria-label={`Главное фото ${code}, ${colorLabel(s.color)}: ${text}`}
                              title={full ? 'Снять отметку' : 'Отметить: фото заменено у всех размеров'}
                              onClick={() => photoMutation.mutate({ offerIds: s.offerIds, done: !full })}
                              className={`whitespace-nowrap rounded-lg px-2 py-1 text-xs ${tone}`}
                            >
                              {colorLabel(s.color)}: {text}
                            </button>
                          );
                        })}
                      </div>
                    </td>
                    <td className={`px-3 py-2 tabular-nums ${stock === 0 ? 'font-semibold text-red-600' : 'text-gray-700'}`}>
                      {stock}
                    </td>
                    <td className="px-3 py-2 text-xs text-gray-600">
                      {sizes.length ? sizes.join(', ') : '—'}
                    </td>
                    <td className="px-3 py-2 text-xs text-gray-600">
                      {colorsOf(items).join(', ') || '—'}
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] text-gray-500">
                      {barcodes.length
                        ? `${barcodes[0]}${barcodes.length > 1 ? ` +${barcodes.length - 1}` : ''}`
                        : '—'}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-gray-900">
                      {minPrice === maxPrice ? money(minPrice) : `${money(minPrice)}–${money(maxPrice)}`}
                    </td>
                    <td className="px-3 py-2 text-xs tabular-nums">
                      {(() => {
                        const r = ratingOf(items, ratings);
                        if (r === null) return <span className="text-gray-300">—</span>;
                        // Порог 90 — не выдумка: ниже него Ozon сам помечает
                        // карточку как требующую доработки.
                        const color =
                          r >= 90 ? 'text-emerald-700' : r >= 70 ? 'text-amber-600' : 'text-red-600';
                        return <span className={`font-semibold ${color}`}>{Math.round(r)}</span>;
                      })()}
                    </td>
                    <td className="px-3 py-2 text-right text-xs tabular-nums">
                      {ordered > 0 ? (
                        <>
                          <span className="font-semibold text-gray-900">{ordered} шт.</span>
                          <span className="block text-gray-400">{money(revenue)}</span>
                        </>
                      ) : (
                        <span className="text-gray-400">нет продаж</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Себестоимость и налог — настройка «задал и забыл», поэтому она под
          списком, а не над ним: сверху то, ради чего раздел открывают. */}
      <EconomicsSettings accountId={accountId} />

      {/* Карточку группы прячем, пока открыт размер: закрытие размера
          возвращает к ней, и «назад» получается само собой. */}
      {openedCard && !opened && openedItems.length > 0 && (
        <PrintCardModal
          accountId={accountId}
          code={openedCard}
          items={openedItems}
          onClose={() => setOpenedCard(null)}
          onOpenSize={(p) => setOpened(p)}
        />
      )}

      {bulkStockOpen && (
        <BulkStockModal
          accountId={accountId}
          offerIds={[...selected]}
          onClose={() => setBulkStockOpen(false)}
        />
      )}

      {opened && (
        <ProductDetailModal
          product={opened}
          accountId={accountId}
          siblings={openedItems}
          onSelect={setOpened}
          onBack={openedCard ? () => setOpened(null) : undefined}
          onClose={() => {
            setOpened(null);
            setOpenedCard(null);
          }}
        />
      )}
    </div>
  );
}
