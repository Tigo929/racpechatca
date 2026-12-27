import { useState, useEffect, type ReactNode } from 'react';
import { usePersistentState } from '../hooks/usePersistentState';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Search, ChevronLeft, ChevronRight, Flame, Clock, Camera, Shirt, Image, Star, AlarmClock, Plus } from 'lucide-react';
import { getDeadlineInfo, tracksDeadline } from '../utils/deadline';
import { getStalledDays } from '../utils/stalled';
import { isHandedOff, shownStatus } from '../utils/canvas-flow';
import { WaitingBadge } from '../components/orders/WaitingBadge';
import { ordersApi } from '../api/orders';
import { StatusBadge, statusStripe } from '../components/ui/StatusBadge';
import { Modal } from '../components/ui/Modal';
import { CreateOrderForm } from '../components/orders/CreateOrderForm';
import { OrderDetail } from '../components/orders/OrderDetail';
import { OrderNavigator } from '../components/orders/OrderNavigator';
import {
  useArrowNavigation,
  useOrderNavigation,
} from '../components/orders/useOrderNavigation';
import { useOrderAutoAdvance } from '../components/orders/useOrderAutoAdvance';
import { MarketplaceBadge } from '../components/ui/MarketplaceBadge';
import { approvalChip } from '../components/orders/order-approval-state';
import { ExecutorFilter } from '../components/orders/ExecutorFilter';
import { FilterChip } from '../components/ui/FilterChip';
import { canvasProductionApi } from '../api/canvasProduction';
import { SortableHeader } from '../components/orders/SortableHeader';
import { nextSort, type OrdersSortField } from '../utils/orders-sort';
import { DeliveryBadge } from '../components/ui/DeliveryBadge';
import { BulkAssignBar } from '../components/orders/BulkAssignBar';
import { BulkShipBar } from '../components/orders/BulkShipBar';
import { BulkShipmentBar } from '../components/orders/BulkShipmentBar';
import { PaymentBadge } from '../components/orders/PaymentBadge';
import { BULK_SHIP_LIMIT, bulkShipBlocker } from '../utils/bulk-ship';
import { bulkAssignBlocker } from '../utils/bulk-assign';
import { bulkShipmentBlocker } from '../utils/bulk-shipment';
import {
  CANVAS_STATUS_FLOW,
  CANVAS_STATUS_LABELS,
  STATUS_FLOW,
  TSHIRT_STATUS_FLOW,
  STATUS_LABELS,
  TSHIRT_STATUS_LABELS,
} from '../constants';
import { displayOrderNumber } from '../utils/order-number';
import { photosShortfall } from '../utils/photos-shortfall';
import { AppShell } from '../components/layout/AppShell';
import { useAuth } from '../context/useAuth';
import type { EnumStatus, EnumProductCategory, OrdersQuery } from '../types/index';

const PAGE_SIZE = 10;

/** Раздел: продукт со своим процессом либо общая воронка обращений. */
export type OrdersSection = 'PHOTO' | 'TSHIRT' | 'CANVAS' | 'LEADS';

const SECTION_TITLE: Record<OrdersSection, string> = {
  PHOTO: 'Фотопечать',
  TSHIRT: 'Футболки',
  CANVAS: 'Холсты',
  LEADS: 'Обращения',
};

function orderPositionsCount(order: {
  items?: unknown[];
  tshirtItems?: unknown[];
  canvasItems?: unknown[];
}): number {
  return (
    (order.items?.length ?? 0) +
    (order.tshirtItems?.length ?? 0) +
    (order.canvasItems?.length ?? 0)
  );
}

function ProductBadge({ productCategory }: { productCategory: EnumProductCategory }) {
  if (productCategory === 'TSHIRT') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold bg-violet-100 text-violet-700">
        <Shirt size={11} aria-hidden="true" /> Футболка
      </span>
    );
  }
  if (productCategory === 'CANVAS') {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold bg-cyan-100 text-cyan-700">
        <Image size={11} aria-hidden="true" /> Холст
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold bg-amber-100 text-amber-700">
      <Camera size={11} aria-hidden="true" /> Фото
    </span>
  );
}

/**
 * Действия пачкой. У каждого свой набор заказов, поэтому один заказ
 * подходит только под одно: назначить, создать отгрузку, отметить отправленным.
 */
type PickKind = 'assign' | 'shipment' | 'ship';

const PICK_TEXT: Record<PickKind, { one: string; all: string }> = {
  assign: { one: 'Выбрать, чтобы назначить исполнителя', all: 'Выбрать все заказы без исполнителя' },
  shipment: { one: 'Выбрать, чтобы создать отгрузку', all: 'Выбрать все заказы, готовые к отгрузке' },
  ship: { one: 'Выбрать для отметки «Отправлен»', all: 'Выбрать все заказы, готовые к отметке «Отправлен»' },
};

interface Props {
  section: OrdersSection;
}

export function OrdersPage({ section }: Props) {
  const { user } = useAuth();
  // Менеджер по оформлению ведёт заказы наравне с админом (без раздела
  // «Управление»), поэтому на страницах заказов он видит всё то же.
  const isAdmin = user?.role === 'ADMIN' || user?.role === 'ORDER_MANAGER';
  const isLeads = section === 'LEADS';

  // Продукт задаётся разделом, а не фильтром: в списке всегда один процесс.
  // У обращений продукт не фиксируем — это общая входящая воронка.
  /*
   * Фильтры и поиск переживают уход в другой раздел: вернувшись, человек
   * ожидает тот же список, а не сброшенный к первой странице. Ключ включает
   * раздел — у заказов на футболки и у обращений отбор свой.
   */
  const [query, setQuery] = useState<OrdersQuery>({
    page: 1,
    limit: PAGE_SIZE,
    ...(isLeads
      ? { status: 'LEAD' as EnumStatus }
      : { productCategory: section }),
  });
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [searchInput, setSearchInput] = usePersistentState(
    `orders-search-${isLeads ? 'leads' : section}`,
    '',
  );

  const qc = useQueryClient();

  // debounce: отправляем поиск через 350ms после последнего нажатия
  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(q => ({ ...q, search: searchInput.trim() || undefined, page: 1 }));
    }, 350);
    return () => clearTimeout(t);
  }, [searchInput]);

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ['orders', query],
    queryFn: () => ordersApi.getAll(query),
    placeholderData: (prev) => prev,
  });

  // Счётчик обращений переехал в общее меню — он нужен из любого раздела,
  // а не только отсюда.

  const orders = data?.data ?? [];
  const meta = data?.meta;

  /*
    Открытый заказ — целиком, тем же запросом, что и карточка внутри окна.
    React Query отдаёт обе стороны из одного кэша, так что лишнего запроса
    это не делает, зато окно и его содержимое всегда говорят одно и то же:
    строка списка успевает устареть, а недобор фотографий красит окно
    целиком, и мигание цвета было бы хуже отсутствия цвета.
  */
  const { data: openOrder } = useQuery({
    queryKey: ['order', selectedId],
    queryFn: () => ordersApi.getById(selectedId!),
    enabled: !!selectedId,
  });
  const openShortfall = openOrder ? photosShortfall(openOrder) : null;

  /*
   * Переход между заказами из открытой карточки.
   *
   * Список берётся тот же, что на экране: с текущими фильтрами, поиском
   * и сортировкой. Раздел сюда не передаётся — в каждом разделе своя
   * страница со своим списком, и один и тот же хук работает в фото,
   * футболках, холстах и обращениях одинаково.
   */
  const nav = useOrderNavigation({
    orders,
    selectedId,
    onSelect: setSelectedId,
    page: meta?.page ?? query.page ?? 1,
    totalPages: meta?.totalPages ?? 1,
    totalItems: meta?.quantityElements ?? orders.length,
    pageSize: meta?.limit ?? PAGE_SIZE,
    onPageChange: (page) => setQuery((q) => ({ ...q, page })),
    isFetching,
  });
  // Стрелки на клавиатуре — пока карточка открыта и человек не печатает.
  useArrowNavigation(!!selectedId, nav);

  /*
   * Заказ ушёл из списка — карточка идёт на следующий, а не закрывается.
   *
   * Сменил статус в «Готово» — заказ выпал из отбора; удалил — исчез совсем.
   * Раньше в обоих случаях окно закрывалось, и человек заново искал в списке
   * место, на котором остановился.
   *
   * Подпись выборки включает раздел: фильтры у разделов свои, и смена
   * раздела — это другой список, а не ушедший заказ.
   */
  const autoAdvance = useOrderAutoAdvance({
    orders,
    selectedId,
    onSelect: setSelectedId,
    listKey: `${section}:${JSON.stringify(query)}`,
    isFetching,
    busy: nav.busy,
  });

  /*
   * Пачка «Отправлен» — у фотозаказов из «Отгрузка создана»,
   * пачка «Создать отгрузки» — у готовых с доставкой Ozon,
   * пачка «Назначить исполнителя» — у фотозаказов без исполнителя.
   *
   * Посылки сдают в пункт выдачи разом, и отмечать их по одной через
   * карточку было долго. Галочки видит тот, кто может создавать отгрузки:
   * администратор и менеджер по оформлению (правила — utils/bulk-ship.ts).
   */
  const bulkEnabled = isAdmin && section === 'PHOTO';
  // Выбор привязан к отбору: другой фильтр или страница — другой список,
  // и галочки из прежнего здесь только запутают. Поэтому без эффекта-сброса:
  // выбор с чужим ключом просто не читается.
  const queryKey = JSON.stringify(query);
  const [pickState, setPickState] = useState<{ key: string; ids: Set<string> }>(
    () => ({ key: queryKey, ids: new Set() }),
  );
  const picked = pickState.key === queryKey ? pickState.ids : new Set<string>();
  const setPicked = (update: Set<string> | ((prev: Set<string>) => Set<string>)) =>
    setPickState(prev => {
      const base = prev.key === queryKey ? prev.ids : new Set<string>();
      return { key: queryKey, ids: typeof update === 'function' ? update(base) : update };
    });
  // Заказ подходит только под одно действие: назначают тех, у кого
  // исполнителя нет, отгружают и отправляют — у кого он есть. Выбрали первый —
  // другие галочки ждут: у пачки одна кнопка, и она относится ко всем выбранным.
  const pickKind = (o: (typeof orders)[number]): PickKind | null =>
    !bulkEnabled
      ? null
      : bulkAssignBlocker(o) === null
        ? 'assign'
        : bulkShipmentBlocker(o) === null
          ? 'shipment'
          : bulkShipBlocker(o) === null
            ? 'ship'
            : null;
  const firstPicked = orders.find(o => picked.has(o.id) && pickKind(o) !== null);
  const activeKind = firstPicked ? pickKind(firstPicked) : null;
  const pickTitle = (kind: PickKind) =>
    activeKind && activeKind !== kind
      ? 'Выбраны заказы для другого действия — сначала снимите их'
      : PICK_TEXT[kind].one;
  // «Выбрать все» — все заказы того же вида. Пока не выбран ни один: в отборе
  // «Готов» — отгрузки, иначе сначала неназначенные.
  const kindOrder: PickKind[] =
    query.status === 'READY' ? ['shipment', 'assign', 'ship'] : ['assign', 'ship', 'shipment'];
  const allKind =
    activeKind ?? kindOrder.find(kind => orders.some(o => pickKind(o) === kind)) ?? 'assign';
  // Кому ещё платить, важно знать до отправки: в «Готов» показываем оплату
  // у всего, что поедет к клиенту. На самовывозе остаток берут при выдаче.
  const showsPayment = (o: (typeof orders)[number]) =>
    bulkEnabled && o.status === 'READY' && o.deliveryMethod !== 'PICKUP';
  const pickableOrders = orders.filter(o => pickKind(o) === allKind);
  const pickedOrders = pickableOrders.filter(o => picked.has(o.id));
  const allPicked = pickableOrders.length > 0 && pickedOrders.length === pickableOrders.length;
  const togglePick = (id: string) =>
    setPicked(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const toggleAll = () =>
    setPicked(allPicked ? new Set() : new Set(pickableOrders.map(o => o.id)));
  const pageSize = query.limit ?? PAGE_SIZE;

  const bulkLimit = (status?: EnumStatus, executorId?: string) =>
    bulkEnabled && (status === 'READY' || status === 'SHIPMENT_CREATED' || executorId === 'none')
      ? BULK_SHIP_LIMIT
      : PAGE_SIZE;
  const setStatus = (status: EnumStatus | undefined) =>
    setQuery(q => ({
      ...q,
      status,
      page: 1,
      // Все ждущие отгрузки и отправки — на одной странице: их отмечают пачкой,
      // и листать ради этого по десять было бы тем же хождением по одному.
      limit: bulkLimit(status, q.executorId),
    }));

  const setProductCategory = (productCategory: EnumProductCategory | undefined) =>
    setQuery(q => ({ ...q, productCategory, page: 1 }));

  const setReviewFilter = (reviewLeft: boolean | undefined) =>
    setQuery(q => ({ ...q, reviewLeft, page: 1 }));

  const setExecutor = (executorId: string | undefined) =>
    setQuery(q => ({ ...q, executorId, page: 1, limit: bulkLimit(q.status, executorId) }));

  const setDelivery = (delivery: 'pickup' | 'delivery' | undefined) =>
    setQuery(q => ({ ...q, delivery, page: 1 }));

  // Фильтры своего направления: повторное нажатие на выбранный чип снимает отбор.
  const setCategoryFilter = <K extends keyof OrdersQuery>(key: K, value: OrdersQuery[K]) =>
    setQuery(q => ({ ...q, [key]: q[key] === value ? undefined : value, page: 1 }));

  // Три состояния на один заголовок: по убыванию, по возрастанию и
  // обратно к обычному порядку работы (см. utils/orders-sort).
  const toggleSort = (field: OrdersSortField) =>
    setQuery(q => ({ ...q, ...nextSort(q, field), page: 1 }));

  // У футболок свой путь заказа — показываем только его статусы. Раньше здесь
  // всегда были фото-статусы, поэтому «Выполнен» и «На стадии дизайна» у
  // футболок нельзя было выбрать вообще.
  const statusFlow = (
    section === 'TSHIRT'
      ? TSHIRT_STATUS_FLOW
      : section === 'CANVAS'
        ? CANVAS_STATUS_FLOW
        : STATUS_FLOW
  ).filter(s =>
    section === 'CANVAS'
      ? // Холсты показывают весь путь, вместе с обращениями. Заказ в
        // «Отгрузке» виден в «Готов»: отдельный отбор ему не нужен.
        s !== 'SHIPMENT_CREATED'
      : s !== 'LEAD',
  );
  const statusLabels =
    section === 'TSHIRT'
      ? TSHIRT_STATUS_LABELS
      : section === 'CANVAS'
        ? CANVAS_STATUS_LABELS
        : STATUS_LABELS;

  const reviewMutation = useMutation({
    mutationFn: ({ id, reviewLeft }: { id: string; reviewLeft: boolean }) =>
      ordersApi.setReview(id, reviewLeft),
    onSuccess: (u) => {
      void qc.invalidateQueries({ queryKey: ['orders'] });
      toast.success(u.clientReviewLeft ? 'Отзыв отмечен' : 'Отметка снята');
    },
    onError: () => toast.error('Не удалось изменить отметку отзыва'),
  });

  const sectionHint = isLeads
    ? 'Входящие обращения по всем направлениям'
    : section === 'TSHIRT'
      ? 'Печать у партнёра-исполнителя'
      : section === 'CANVAS'
        ? 'Печать у подрядчика с расчетом маржи'
      : 'Печать своими силами';

  return (
    <AppShell
      title={SECTION_TITLE[section]}
      subtitle={sectionHint}
      onRefresh={() => void refetch()}
      actions={isAdmin ? (
        <button
          onClick={() => setCreateOpen(true)}
          className="flex items-center gap-1.5 px-3.5 min-h-[44px] bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
        >
          <Plus size={15} aria-hidden="true" />
          <span className="hidden sm:inline">Новая заявка</span>
        </button>
      ) : undefined}
    >
      <div className="space-y-4">

        {/* Рубильник цены производства холстов на месяц (03.12.2026). */}
        {section === 'CANVAS' && isAdmin && <CanvasRegimeBanner />}

        {/* Поиск */}
        <div className="relative">
          <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" aria-hidden="true" />
          <input
            type="search"
            value={searchInput}
            onChange={e => setSearchInput(e.target.value)}
            placeholder="Последние 3 цифры номера, контакт или заметка…"
            className="w-full pl-9 pr-4 py-2.5 bg-white border border-gray-200 rounded-xl text-sm text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-transparent transition-shadow"
            style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}
          />
        </div>

        {/* Фильтры */}
        <div className="bg-white rounded-2xl border border-gray-100/80 px-4 py-3 space-y-3" style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
          {/* В обращениях продукт — фильтр: воронка общая для обоих направлений */}
          {isLeads && (
            <div className="flex items-center gap-3 flex-wrap">
              <span className="text-xs font-semibold text-gray-400 uppercase tracking-wider flex-shrink-0">Продукт</span>
              <div className="flex gap-1.5 flex-wrap">
                <FilterChip active={!query.productCategory} onClick={() => setProductCategory(undefined)}>
                  Все
                </FilterChip>
                <FilterChip active={query.productCategory === 'PHOTO'} onClick={() => setProductCategory('PHOTO')}>
                  <Camera size={11} aria-hidden="true" className="inline mr-1" />Фото
                </FilterChip>
                <FilterChip active={query.productCategory === 'TSHIRT'} onClick={() => setProductCategory('TSHIRT')}>
                  <Shirt size={11} aria-hidden="true" className="inline mr-1" />Футболки
                </FilterChip>
                <FilterChip active={query.productCategory === 'CANVAS'} onClick={() => setProductCategory('CANVAS')}>
                  <Image size={11} aria-hidden="true" className="inline mr-1" />Холсты
                </FilterChip>
              </div>
            </div>
          )}
          {/*
            Фильтра «Откуда» здесь больше нет.

            Футболки с площадки — отдельное направление: деньги считает
            Ozon, отгрузку подтверждает он же, и в общем списке такие
            заказы были шумом, сквозь который не видно собственную
            очередь. Теперь они живут только в разделе «Маркетплейс»,
            где по отправлению открывается та же карточка заказа —
            с согласованием макета, ТЗ исполнителю и статусами.

            Сервер прячет их сам, когда фильтр не задан (marketplaceWhere
            в order-photo.service.ts), поэтому убрать кнопки достаточно.
          */}
          {/* Статусы только своего продукта: у футболок свой путь заказа */}
          {!isLeads && (
            <div className="flex items-center gap-3 flex-wrap">
              <span className="text-xs font-semibold text-gray-400 uppercase tracking-wider flex-shrink-0">Статус</span>
              <div className="flex gap-1.5 flex-wrap">
                <FilterChip active={!query.status} onClick={() => setStatus(undefined)}>Все</FilterChip>
                {statusFlow.map(s => (
                  <FilterChip key={s} active={query.status === s} onClick={() => setStatus(s)}>
                    {statusLabels[s]}
                  </FilterChip>
                ))}
              </div>
            </div>
          )}
          {/* Отбор по исполнителю: кто что ведёт и что на ком висит.
              В обращениях не показываем — там работа ещё никому не роздана. */}
          {/* Исполнитель — только у фото: футболки и холсты ведёт владелец сам. */}
          {isAdmin && !isLeads && section === 'PHOTO' && (
            <ExecutorFilter
              productCategory={query.productCategory}
              value={query.executorId}
              onChange={setExecutor}
            />
          )}
          {/*
            Фильтры своего направления (02.12.2026): у фото, футболок и
            холстов свои процессы, и общий шаблон путал.
          */}
          {!isLeads && section === 'PHOTO' && (
            <>
              <FilterRow label="Срочность">
                <FilterChip active={query.urgent === undefined} onClick={() => setQuery(q => ({ ...q, urgent: undefined, page: 1 }))}>Все</FilterChip>
                <FilterChip active={query.urgent === true} onClick={() => setCategoryFilter('urgent', true)}>⚡ Срочные</FilterChip>
                <FilterChip active={query.urgent === false} onClick={() => setCategoryFilter('urgent', false)}>Обычные</FilterChip>
              </FilterRow>
              <FilterRow label="Формат">
                <FilterChip active={!query.photoFormat} onClick={() => setQuery(q => ({ ...q, photoFormat: undefined, page: 1 }))}>Все</FilterChip>
                {PHOTO_FORMAT_CHIPS.map(([value, label]) => (
                  <FilterChip key={value} active={query.photoFormat === value} onClick={() => setCategoryFilter('photoFormat', value)}>
                    {label}
                  </FilterChip>
                ))}
              </FilterRow>
            </>
          )}
          {!isLeads && section === 'TSHIRT' && (
            <>
              <FilterRow label="Макет">
                <FilterChip active={!query.mockup} onClick={() => setQuery(q => ({ ...q, mockup: undefined, page: 1 }))}>Все</FilterChip>
                <FilterChip active={query.mockup === 'none'} onClick={() => setCategoryFilter('mockup', 'none')}>Нет макета</FilterChip>
                <FilterChip active={query.mockup === 'waiting'} onClick={() => setCategoryFilter('mockup', 'waiting')}>Ждём ответа клиента</FilterChip>
                <FilterChip active={query.mockup === 'approved'} onClick={() => setCategoryFilter('mockup', 'approved')}>Подтверждён</FilterChip>
              </FilterRow>
              <FilterRow label="Изделие">
                <FilterChip active={query.clientItem === undefined} onClick={() => setQuery(q => ({ ...q, clientItem: undefined, page: 1 }))}>Все</FilterChip>
                <FilterChip active={query.clientItem === false} onClick={() => setCategoryFilter('clientItem', false)}>Наша футболка</FilterChip>
                <FilterChip active={query.clientItem === true} onClick={() => setCategoryFilter('clientItem', true)}>Изделие заказчика</FilterChip>
              </FilterRow>
            </>
          )}
          {!isLeads && section === 'CANVAS' && (
            <>
              <FilterRow label="Размер">
                <FilterChip active={!query.canvasSize} onClick={() => setQuery(q => ({ ...q, canvasSize: undefined, page: 1 }))}>Все</FilterChip>
                {CANVAS_SIZE_CHIPS.map(size => (
                  <FilterChip key={size} active={query.canvasSize === size} onClick={() => setCategoryFilter('canvasSize', size)}>
                    {size.replace('x', '×')}
                  </FilterChip>
                ))}
              </FilterRow>
              <FilterRow label="Опции">
                <FilterChip active={!query.canvasVarnish && !query.canvasFrame} onClick={() => setQuery(q => ({ ...q, canvasVarnish: undefined, canvasFrame: undefined, page: 1 }))}>Все</FilterChip>
                <FilterChip active={!!query.canvasVarnish} onClick={() => setCategoryFilter('canvasVarnish', true)}>С лаком</FilterChip>
                <FilterChip active={!!query.canvasFrame} onClick={() => setCategoryFilter('canvasFrame', true)}>С подрамником</FilterChip>
              </FilterRow>
            </>
          )}
          {/* Как забирают заказ: самовывоз собирают к приходу человека,
              посылку надо успеть отдать в пункт выдачи. Это два разных
              дня, и смотреть их вперемешку неудобно. */}
          {!isLeads && (
            <div className="flex items-center gap-3 flex-wrap">
              <span className="text-xs font-semibold text-gray-400 uppercase tracking-wider flex-shrink-0">Получение</span>
              <div className="flex gap-1.5 flex-wrap">
                <FilterChip active={!query.delivery} onClick={() => setDelivery(undefined)}>Все</FilterChip>
                <FilterChip active={query.delivery === 'pickup'} onClick={() => setDelivery('pickup')}>
                  Самовывоз
                </FilterChip>
                <FilterChip active={query.delivery === 'delivery'} onClick={() => setDelivery('delivery')}>
                  Доставка
                </FilterChip>
              </div>
            </div>
          )}
          {/* Порядок списка. На телефоне таблицы с заголовками нет, а
              вопрос «что горит» и «где дорогие» тот же самый. */}
          {!isLeads && (
            <div className="flex items-center gap-3 flex-wrap md:hidden">
              <span className="text-xs font-semibold text-gray-400 uppercase tracking-wider flex-shrink-0">Порядок</span>
              <div className="flex gap-1.5 flex-wrap">
                <FilterChip active={!query.sort} onClick={() => setQuery(q => ({ ...q, sort: undefined, dir: undefined, page: 1 }))}>
                  Как в работе
                </FilterChip>
                <FilterChip active={query.sort === 'deadline'} onClick={() => toggleSort('deadline')}>
                  Дедлайн {query.sort === 'deadline' ? (query.dir === 'asc' ? '↑' : '↓') : ''}
                </FilterChip>
                <FilterChip active={query.sort === 'total'} onClick={() => toggleSort('total')}>
                  Сумма {query.sort === 'total' ? (query.dir === 'asc' ? '↑' : '↓') : ''}
                </FilterChip>
              </div>
            </div>
          )}
          {/* Фильтр по отзыву — только для администратора */}
          {isAdmin && (
            <div className="flex items-center gap-3 flex-wrap">
              <span className="text-xs font-semibold text-gray-400 uppercase tracking-wider flex-shrink-0">Отзыв</span>
              <div className="flex gap-1.5 flex-wrap">
                <FilterChip active={query.reviewLeft === undefined} onClick={() => setReviewFilter(undefined)}>Все</FilterChip>
                <FilterChip active={query.reviewLeft === true} onClick={() => setReviewFilter(true)}>
                  <Star size={11} aria-hidden="true" className="inline mr-1" />Оставлен
                </FilterChip>
                <FilterChip active={query.reviewLeft === false} onClick={() => setReviewFilter(false)}>
                  Без отзыва
                </FilterChip>
              </div>
            </div>
          )}
        </div>

        {/* Таблица */}
        <div className="bg-white rounded-2xl overflow-hidden" style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.06), 0 4px 16px rgba(0,0,0,0.04)', border: '1px solid rgba(0,0,0,0.05)' }}>
          {isLoading ? (
            <div className="flex flex-col items-center justify-center py-24 gap-3">
              <div role="status" aria-label="Загрузка заявок" className="animate-spin rounded-full h-8 w-8 border-2 border-indigo-100 border-t-indigo-600" />
              <p className="text-xs text-gray-400">Загружаем заявки…</p>
            </div>
          ) : orders.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-24 text-gray-400 gap-2">
              <div className="w-14 h-14 rounded-2xl bg-gray-50 flex items-center justify-center mb-1">
                <Search size={24} className="opacity-40" />
              </div>
              <p className="text-sm font-medium text-gray-500">Заявок не найдено</p>
              <p className="text-xs text-gray-400">Попробуйте изменить фильтры или создайте новую заявку</p>
            </div>
          ) : (
            <>
            {/* Мобильный вид — карточки вместо широкой таблицы */}
            <div className="md:hidden divide-y divide-gray-100">
              {orders.map((order, idx) => {
                const tracked = tracksDeadline(order);
                const dl = tracked
                  ? getDeadlineInfo(order.deadline, order.createdAt)
                  : { rowClass: '', badgeClass: '', label: '' };
                const isClosed = isHandedOff(order);
                const isPaid = order.status === 'PAID';
                const showUrgent = order.isUrgent && !isClosed;
                const stalledDays = getStalledDays(order);
                // Что с макетом: вопрос отдельный от статуса заказа.
                const approval = approvalChip(order.approvals);
                const kind = pickKind(order);
                const pickLocked = !!activeKind && activeKind !== kind;
                return (
                  <div key={order.id} className="flex items-stretch">
                  {kind && (
                    // Галочка вне кнопки карточки: вложенный элемент управления
                    // внутри кнопки — неверная разметка, и нажатие уходило бы в обе.
                    <label
                      className={`flex items-center pl-3 pr-1 ${pickLocked ? 'opacity-40' : 'cursor-pointer'}`}
                      title={pickTitle(kind)}
                    >
                      <input
                        type="checkbox"
                        className="h-5 w-5 accent-emerald-600"
                        checked={picked.has(order.id)}
                        disabled={pickLocked}
                        onChange={() => togglePick(order.id)}
                        aria-label={`Выбрать заказ ${displayOrderNumber(order)}`}
                      />
                    </label>
                  )}
                  <button
                    onClick={() => setSelectedId(order.id)}
                    /*
                      Полоса слева — цвет этапа: по ней видно, где заказ,
                      не читая подписи. Срочность осталась красной подложкой,
                      а не полосой: иначе два разных смысла дрались бы за
                      одно место, и этап у срочного заказа пропадал бы.
                    */
                    className={`flex-1 min-w-0 text-left px-4 py-3.5 active:bg-indigo-50 transition-colors border-l-[3px] ${statusStripe(shownStatus(order))} ${
                      isPaid ? 'opacity-50' : showUrgent ? 'bg-red-50' : ''
                    }`}
                  >
                    <div className="flex items-start gap-3">
                    <span className="text-sm text-gray-400 tabular-nums pt-0.5 w-5 text-right shrink-0">
                      {(query.page ? query.page - 1 : 0) * pageSize + idx + 1}
                    </span>
                    <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      {/* Номер площадки, если заказ с неё: в списке его ищут
                          глазами, сверяя с кабинетом Ozon. Внутренний номер
                          остаётся в карточке заказа. */}
                      <span className="flex items-center gap-1.5 font-mono text-sm font-bold text-indigo-700 tabular-nums">
                        {showUrgent && <Flame size={13} className="text-red-500 flex-shrink-0" aria-hidden="true" />}
                        {displayOrderNumber(order)}
                      </span>
                      <StatusBadge status={order.status} productCategory={order.productCategory} deliveryMethod={order.deliveryMethod} marketplacePrint={order.isMarketplacePrint ?? false} size="sm" />
                    </div>
                    <div className="flex items-center gap-2 flex-wrap text-xs text-gray-500">
                      <ProductBadge productCategory={order.productCategory} />
                      <MarketplaceBadge
                        source={order.sourceOrder}
                        postingNumber={order.marketplacePostingNumber}
                      />
                      <DeliveryBadge method={order.deliveryMethod} />
                      <span className="tabular-nums">
                        {new Date(order.createdAt).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })}
                      </span>
                      {/* Дата одинакова у заявки десятиминутной давности и
                          у вчерашней — ожидание показываем отдельно. */}
                      <WaitingBadge order={order} />
                    </div>
                    <div className="flex items-center justify-between gap-2 mt-1.5">
                      <div className="flex items-center gap-2 text-xs">
                        {tracked && !isClosed && dl.label ? (
                          <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-medium ${dl.badgeClass}`}>
                            <Clock size={9} aria-hidden="true" /> {dl.label}
                          </span>
                        ) : null}
                        {stalledDays !== null && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-medium bg-red-50 text-red-700 border border-red-200">
                            <AlarmClock size={9} aria-hidden="true" /> завис {stalledDays} дн.
                          </span>
                        )}
                        {approval && (
                          <span
                            className={`inline-flex items-center rounded-md px-2 py-0.5 font-medium ${approval.className}`}
                            title={approval.title}
                          >
                            {approval.label}
                          </span>
                        )}
                        <span className="text-gray-400 tabular-nums">
                          {orderPositionsCount(order)} поз.
                        </span>
                        {isAdmin && order.clientReviewLeft && (
                          <span className="inline-flex items-center gap-0.5 text-emerald-600 font-medium">
                            <Star size={10} aria-hidden="true" className="fill-emerald-600" /> отзыв
                          </span>
                        )}
                        {isAdmin && !order.clientReviewLeft && order.reviewRequestSentAt && (
                          <span className="inline-flex items-center gap-0.5 text-sky-600 font-medium" title="Оператор отправил клиенту запрос отзыва">
                            📨 запрос
                          </span>
                        )}
                      </div>
                      {isAdmin && (
                        <span className="flex items-center gap-2 text-sm font-bold text-gray-900 tabular-nums">
                          {showsPayment(order) && <PaymentBadge order={order} />}
                          {(order.totalOrder ?? 0).toLocaleString()} ₽
                        </span>
                      )}
                    </div>
                    </div>
                    </div>
                  </button>
                  </div>
                );
              })}
            </div>
            {/* Десктопный вид — таблица */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr style={{ background: '#F8FAFC', borderBottom: '1px solid #F1F5F9' }}>
                    {bulkEnabled && (
                      <th scope="col" className="pl-4 py-3 w-8">
                        {pickableOrders.length > 0 && (
                          <input
                            type="checkbox"
                            className="h-4 w-4 accent-emerald-600 cursor-pointer"
                            checked={allPicked}
                            onChange={toggleAll}
                            aria-label={PICK_TEXT[allKind].all}
                            title={`${PICK_TEXT[allKind].all} на этой странице`}
                          />
                        )}
                      </th>
                    )}
                    <th scope="col" className="px-4 py-3 text-right text-xs font-semibold text-gray-400 uppercase tracking-wider w-12">№</th>
                    <th scope="col" className="px-5 py-3 text-left text-xs font-semibold text-gray-400 uppercase tracking-wider">Номер</th>
                    <th scope="col" className="px-5 py-3 text-left text-xs font-semibold text-gray-400 uppercase tracking-wider">Тип</th>
                    <th scope="col" className="px-5 py-3 text-left text-xs font-semibold text-gray-400 uppercase tracking-wider">Дата</th>
                    <SortableHeader
                      label="Дедлайн"
                      field="deadline"
                      sort={query.sort}
                      dir={query.dir}
                      onToggle={toggleSort}
                    />
                    <th scope="col" className="px-5 py-3 text-left text-xs font-semibold text-gray-400 uppercase tracking-wider">Статус</th>
                    <th scope="col" className="px-5 py-3 text-left text-xs font-semibold text-gray-400 uppercase tracking-wider">Доставка</th>
                    <th scope="col" className="px-5 py-3 text-left text-xs font-semibold text-gray-400 uppercase tracking-wider">Позиций</th>
                    {isAdmin && (
                      <th scope="col" className="px-5 py-3 text-center text-xs font-semibold text-gray-400 uppercase tracking-wider">Отзыв</th>
                    )}
                    {isAdmin && (
                      <SortableHeader
                        label="Сумма"
                        field="total"
                        sort={query.sort}
                        dir={query.dir}
                        onToggle={toggleSort}
                        align="right"
                      />
                    )}
                  </tr>
                </thead>
                <tbody>
                  {orders.map((order, idx) => {
                    const tracked = tracksDeadline(order);
                    const dl = tracked
                      ? getDeadlineInfo(order.deadline, order.createdAt)
                      : { rowClass: '', badgeClass: '', label: '' };
                    // Статусы, при которых заказ уже закрыт/выполнен —
                    // срочность и дедлайн-предупреждения больше не нужны.
                    const isClosed = isHandedOff(order);
                    const isPaid = order.status === 'PAID';
                    const showUrgent = order.isUrgent && !isClosed;
                    const stalledDays = getStalledDays(order);
                    const approval = approvalChip(order.approvals);
                    const kind = pickKind(order);
                    const rowBg = isPaid
                      ? 'opacity-50'
                      : showUrgent
                        ? 'bg-red-50 hover:bg-red-100'
                        : (tracked && !isClosed && dl.rowClass) || (idx % 2 === 0 ? 'hover:bg-indigo-50/40' : 'bg-slate-50/60 hover:bg-indigo-50/40');
                    return (
                    <tr
                      key={order.id}
                      onClick={() => setSelectedId(order.id)}
                      className={`cursor-pointer group border-l-[3px] ${statusStripe(shownStatus(order))} ${rowBg} ${showUrgent ? 'bg-red-50' : ''}`}
                      style={{ borderBottom: '1px solid #F8FAFC' }}
                    >
                      {bulkEnabled && (
                        <td
                          className="pl-4 py-3.5"
                          // Клик по ячейке с галочкой не открывает карточку.
                          onClick={(e) => e.stopPropagation()}
                        >
                          {kind && (
                            <input
                              type="checkbox"
                              className="h-4 w-4 accent-emerald-600 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
                              checked={picked.has(order.id)}
                              disabled={!!activeKind && activeKind !== kind}
                              onChange={() => togglePick(order.id)}
                              aria-label={`Выбрать заказ ${displayOrderNumber(order)}`}
                              title={pickTitle(kind)}
                            />
                          )}
                        </td>
                      )}
                      <td className="px-4 py-3.5 text-right text-sm text-gray-400 tabular-nums">
                        {(query.page ? query.page - 1 : 0) * pageSize + idx + 1}
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-2">
                          {showUrgent && (
                            <Flame size={13} className="text-red-500 flex-shrink-0 motion-safe:animate-pulse" aria-hidden="true" />
                          )}
                          <span className="font-mono text-sm font-bold text-indigo-700 group-hover:text-indigo-900 tabular-nums">
                            {displayOrderNumber(order)}
                          </span>
                        </div>
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <ProductBadge productCategory={order.productCategory} />
                          <MarketplaceBadge
                            source={order.sourceOrder}
                            postingNumber={order.marketplacePostingNumber}
                          />
                        </div>
                      </td>
                      <td className="px-5 py-3.5 text-sm text-gray-500 tabular-nums">
                        <div className="flex flex-col items-start gap-1">
                          <span>
                            {new Date(order.createdAt).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })}
                          </span>
                          {/* Сколько заявка ждёт ответа: первые минуты
                              решают, останется ли заказ нашим. */}
                          <WaitingBadge order={order} />
                        </div>
                      </td>
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {tracked && !isClosed && dl.label ? (
                            <span className={`inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-lg font-medium ${dl.badgeClass}`}>
                              <Clock size={10} aria-hidden="true" /> {dl.label}
                            </span>
                          ) : stalledDays === null ? (
                            <span className="text-gray-300 text-xs">—</span>
                          ) : null}
                          {stalledDays !== null && (
                            <span
                              className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-lg font-medium bg-red-50 text-red-700 border border-red-200"
                              title="Статус не менялся — заказ стоит без движения"
                            >
                              <AlarmClock size={10} aria-hidden="true" /> завис {stalledDays} дн.
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-5 py-3.5">
                        <StatusBadge status={order.status} productCategory={order.productCategory} deliveryMethod={order.deliveryMethod} marketplacePrint={order.isMarketplacePrint ?? false} size="sm" />
                        {/* Вторая строка — про макет: статус заказа про него
                            молчит, пока Telegram не подтвердит доставку. */}
                        {approval && (
                          <div
                            className={`mt-1 inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-medium ${approval.className}`}
                            title={approval.title}
                          >
                            {approval.label}
                          </div>
                        )}
                      </td>
                      <td className="px-5 py-3.5"><DeliveryBadge method={order.deliveryMethod} /></td>
                      <td className="px-5 py-3.5">
                        <span className="text-sm font-medium text-gray-700 tabular-nums">
                          {orderPositionsCount(order)} шт.
                        </span>
                        {order.items?.some((item) => item.quantity <= 0) && (
                          <span className="block text-xs font-medium text-amber-700">фото не посчитаны</span>
                        )}
                      </td>
                      {isAdmin && (
                        <td className="px-5 py-3.5 text-center">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              reviewMutation.mutate({ id: order.id, reviewLeft: !order.clientReviewLeft });
                            }}
                            disabled={reviewMutation.isPending}
                            title={order.clientReviewLeft ? 'Отзыв оставлен — снять отметку' : 'Отметить, что клиент оставил отзыв'}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold transition-colors disabled:opacity-50 ${
                              order.clientReviewLeft
                                ? 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200'
                                : 'bg-gray-100 text-gray-400 hover:bg-amber-100 hover:text-amber-700'
                            }`}
                          >
                            <Star size={11} aria-hidden="true" className={order.clientReviewLeft ? 'fill-emerald-600' : ''} />
                            {order.clientReviewLeft ? 'Оставил' : 'Нет'}
                          </button>
                          {!order.clientReviewLeft && order.reviewRequestSentAt && (
                            <div className="mt-1 text-[11px] text-sky-600" title={order.reviewRequestSentBy ? `Отправил: ${order.reviewRequestSentBy}` : undefined}>
                              📨 запрос отправлен
                            </div>
                          )}
                        </td>
                      )}
                      {isAdmin && (
                        <td className="px-5 py-3.5 text-right">
                          <span className="text-sm font-bold text-gray-900 tabular-nums">
                            {(order.totalOrder ?? 0).toLocaleString()} ₽
                          </span>
                          {showsPayment(order) && (
                            <div className="mt-1">
                              <PaymentBadge order={order} />
                            </div>
                          )}
                        </td>
                      )}
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            </>
          )}
        </div>

        {/* Полосы держим в разметке всегда: в них живёт окно
            с результатом, и оно не должно пропасть вместе с выбором. */}
        {bulkEnabled && (
          <>
            <BulkAssignBar
              selected={activeKind === 'assign' ? pickedOrders : []}
              onClear={() => setPicked(new Set())}
              onFinished={(failedIds) => setPicked(new Set(failedIds))}
            />
            <BulkShipmentBar
              selected={activeKind === 'shipment' ? pickedOrders : []}
              onClear={() => setPicked(new Set())}
              onFinished={(failedIds) => setPicked(new Set(failedIds))}
            />
            <BulkShipBar
              selected={activeKind === 'ship' ? pickedOrders : []}
              onClear={() => setPicked(new Set())}
              onFinished={(failedIds) => setPicked(new Set(failedIds))}
            />
          </>
        )}

        {/* Пагинация */}
        {meta && meta.totalPages > 1 && (
          <div className="flex items-center justify-between">
            <span className="text-xs text-gray-400">Стр. {meta.page} из {meta.totalPages} · {meta.quantityElements} записей</span>
            <div className="flex gap-1">
              <button disabled={meta.page === 1}
                onClick={() => setQuery(q => ({ ...q, page: (q.page ?? 1) - 1 }))}
                className="p-2 rounded-xl bg-white border border-gray-200 hover:border-indigo-300 hover:bg-indigo-50 disabled:opacity-30 disabled:cursor-not-allowed transition-colors shadow-sm">
                <ChevronLeft size={16} className="text-gray-600" />
              </button>
              <button disabled={meta.page === meta.totalPages}
                onClick={() => setQuery(q => ({ ...q, page: (q.page ?? 1) + 1 }))}
                className="p-2 rounded-xl bg-white border border-gray-200 hover:border-indigo-300 hover:bg-indigo-50 disabled:opacity-30 disabled:cursor-not-allowed transition-colors shadow-sm">
                <ChevronRight size={16} className="text-gray-600" />
              </button>
            </div>
          </div>
        )}
      </div>

      {isAdmin && (
        <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Новая заявка" size="lg">
          <CreateOrderForm
            onClose={() => setCreateOpen(false)}
            onCreated={(orderId) => setSelectedId(orderId)}
          />
        </Modal>
      )}

      <Modal
        open={!!selectedId}
        onClose={() => setSelectedId(null)}
        title={openShortfall ? 'Заявка — не хватает фотографий' : 'Заявка'}
        size="xl"
        /*
          Фотографий доехало меньше, чем в заказе, — окно красное целиком.
          Строку в примечании пролистывали, и заказ уезжал в печать
          неполным; цвет всего окна пролистать нельзя.
        */
        tone={openShortfall ? 'alert' : 'normal'}
        bodyKey={selectedId}
        headerExtra={
          <OrderNavigator
            position={nav.position}
            total={nav.total}
            canPrev={nav.canPrev}
            canNext={nav.canNext}
            onPrev={nav.prev}
            onNext={nav.next}
            busy={nav.busy}
          />
        }
      >
        {selectedId && (
          <OrderDetail
            orderId={selectedId}
            onDeleted={() => autoAdvance.advanceFrom(selectedId)}
          />
        )}
      </Modal>
    </AppShell>
  );
}

/** Группы формата фото: в позициях формат записан текстом, сервер ищет все написания. */
const PHOTO_FORMAT_CHIPS: [NonNullable<OrdersQuery['photoFormat']>, string][] = [
  ['10x15', '10×15'],
  ['7.5x10', '7,5×10'],
  ['polaroid', 'Полароид'],
  ['instax', 'Инстакс'],
  ['a4', 'А4'],
];

/** Ходовые размеры холста. */
const CANVAS_SIZE_CHIPS = ['30x40', '40x50', '40x60', '50x70', '60x90'];

/** Ряд фильтров с подписью — как у «Статус» и «Получение». */
function FilterRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3 flex-wrap">
      <span className="text-xs font-semibold text-gray-400 uppercase tracking-wider flex-shrink-0">{label}</span>
      <div className="flex gap-1.5 flex-wrap">{children}</div>
    </div>
  );
}

const MONTHS_RU = ['январе', 'феврале', 'марте', 'апреле', 'мае', 'июне', 'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре'];

/**
 * «В декабре передано подрядчику 7 из 10 — себестоимость: розница −20 %».
 * Набрали 10 — весь месяц считается по опту, и плашка становится зелёной.
 */
function CanvasRegimeBanner() {
  const { data } = useQuery({
    queryKey: ['canvas-month-regime'],
    queryFn: canvasProductionApi.regime,
    staleTime: 60_000,
  });
  if (!data) return null;
  const wholesale = data.regime === 'WHOLESALE';
  const monthName = MONTHS_RU[Number(data.month.slice(5, 7)) - 1] ?? data.month;
  const left = Math.max(0, data.threshold - data.passedOrders);
  return (
    <div
      className={`rounded-xl border px-4 py-3 text-sm ${
        wholesale ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-amber-200 bg-amber-50 text-amber-800'
      }`}
    >
      <span className="font-semibold">
        В {monthName} передано подрядчику {data.passedOrders}{data.fixed ? '' : ` из ${data.threshold}`}
      </span>
      {' — себестоимость: '}
      <span className="font-semibold">{data.label}</span>
      {data.fixed
        ? '. Так решил подрядчик: до конца месяца число заказов на цену не влияет.'
        : wholesale
        ? '. Порог набран: все заказы месяца считаются по опту.'
        : `. До опта осталось ${left} — тогда весь месяц пересчитается по оптовому прайсу.`}
    </div>
  );
}
