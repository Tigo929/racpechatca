import type {
  OrdersResponse,
  OrdersStats,
  OrderPhoto,
  CreateOrderDto,
  UpdateOrderDto,
  UpdateStatusDto,
  UpdateItemDto,
  CreateItemDto,
  OrdersQuery,
  ExecutorWorkload,
  ItemTshirt,
  ItemCanvas,
  CreateTshirtItemDto,
  UpdateTshirtItemDto,
  CreateCanvasItemDto,
  UpdateCanvasItemDto,
  BulkAssignResult, BulkShipResult,
} from '../types/index';
import type { OrderMoney } from '../utils/order-money';
import { api } from './client';

/** Фильтры своего направления — одинаково для списка и для счётчиков. */
function setCategoryParams(params: URLSearchParams, query: OrdersQuery): void {
  if (query.urgent !== undefined) params.set('urgent', String(query.urgent));
  if (query.photoFormat) params.set('photoFormat', query.photoFormat);
  if (query.mockup) params.set('mockup', query.mockup);
  if (query.clientItem !== undefined) params.set('clientItem', String(query.clientItem));
  if (query.canvasSize) params.set('canvasSize', query.canvasSize);
  if (query.canvasVarnish) params.set('canvasVarnish', 'true');
  if (query.canvasFrame) params.set('canvasFrame', 'true');
}

export const ordersApi = {
  getAll: async (query: OrdersQuery = {}): Promise<OrdersResponse> => {
    const params = new URLSearchParams();
    if (query.page) params.set('page', String(query.page));
    if (query.limit) params.set('limit', String(query.limit));
    if (query.status) params.set('status', query.status);
    if (query.sourceOrder) params.set('sourceOrder', query.sourceOrder);
    if (query.productCategory) params.set('productCategory', query.productCategory);
    if (query.reviewLeft !== undefined) params.set('reviewLeft', String(query.reviewLeft));
    if (query.search) params.set('search', query.search);
    if (query.executorId) params.set('executorId', query.executorId);
    if (query.delivery) params.set('delivery', query.delivery);
    setCategoryParams(params, query);
    /*
      Порядок списка. Без него сервер отдаёт обычный порядок работы:
      активные сверху, срочные выше, дальше по дате.
    */
    if (query.sort) params.set('sort', query.sort);
    if (query.dir) params.set('dir', query.dir);
    /*
      Заказы с площадок. Параметр не передавался вовсе, и переключатель
      «Только маркетплейс / Без них / Все» ничего не менял: сервер каждый
      раз применял умолчание.
    */
    if (query.marketplace) params.set('marketplace', query.marketplace);
    const { data } = await api.get<OrdersResponse>(`/order-photo?${params}`);
    return data;
  },

  getStats: async (query: OrdersQuery = {}): Promise<OrdersStats> => {
    const params = new URLSearchParams();
    if (query.status) params.set('status', query.status);
    if (query.sourceOrder) params.set('sourceOrder', query.sourceOrder);
    if (query.productCategory) params.set('productCategory', query.productCategory);
    if (query.reviewLeft !== undefined) params.set('reviewLeft', String(query.reviewLeft));
    if (query.search) params.set('search', query.search);
    if (query.executorId) params.set('executorId', query.executorId);
    // Счётчики считаем по тому же отбору, что и список: иначе над
    // отфильтрованным списком висит число из другого набора заказов.
    if (query.delivery) params.set('delivery', query.delivery);
    setCategoryParams(params, query);
    if (query.marketplace) params.set('marketplace', query.marketplace);
    const qs = params.toString();
    const { data } = await api.get<OrdersStats>(`/order-photo/stats${qs ? `?${qs}` : ''}`);
    return data;
  },

  /** Кто сколько тянет прямо сейчас — для отбора по исполнителю. */
  getExecutorWorkload: async (
    query: Pick<OrdersQuery, 'productCategory'> = {},
  ): Promise<ExecutorWorkload[]> => {
    const params = new URLSearchParams();
    if (query.productCategory) params.set('productCategory', query.productCategory);
    const qs = params.toString();
    const { data } = await api.get<ExecutorWorkload[]>(
      `/order-photo/executor-workload${qs ? `?${qs}` : ''}`,
    );
    return data;
  },

  /**
   * «Фотографии собраны» — снять красную карточку недобора.
   *
   * Хвост снимков часто приходит мимо сайта: в переписке, ссылкой на
   * облако. Сервер такого не видит, поэтому тревогу снимает человек.
   */
  markPhotosCollected: async (orderId: string): Promise<OrderPhoto> => {
    const { data } = await api.patch<OrderPhoto>(
      `/order-photo/${orderId}/photos-collected`,
    );
    return data;
  },

  setReview: async (orderId: string, reviewLeft: boolean): Promise<OrderPhoto> => {
    const { data } = await api.patch<OrderPhoto>(`/order-photo/${orderId}/review`, { reviewLeft });
    return data;
  },

  /**
   * Клиент написал нам в Telegram — записать его ник.
   *
   * Пустая строка убирает запись: клиент дал не тот ник, и держать мусор
   * в заказе хуже, чем не держать ничего.
   */
  setClientTelegram: async (
    orderId: string,
    value: string,
  ): Promise<OrderPhoto> => {
    const { data } = await api.patch<OrderPhoto>(
      `/order-photo/${orderId}/client-telegram`,
      { value },
    );
    return data;
  },

  /**
   * Код из сообщения клиента («Код: K7M2H») — привязать заказ к нажатию
   * «Написать» на сайте, чтобы реклама получила этот заказ.
   */
  linkSiteCode: async (orderId: string, value: string): Promise<OrderPhoto> => {
    const { data } = await api.patch<OrderPhoto>(
      `/order-photo/${orderId}/site-code`,
      { value },
    );
    return data;
  },

  /**
   * Текст первого сообщения клиенту — тот же, что отправляет воркер
   * в телеграм. Нужен там, где написать автоматически нельзя.
   */
  getGreetingText: async (orderId: string): Promise<string> => {
    const { data } = await api.get<{ text: string }>(
      `/order-photo/${orderId}/greeting-text`,
    );
    return data.text;
  },

  /**
   * Сообщение клиенту: подтверждение заказа, готовность или вопрос, как
   * забрать срочный заказ.
   *
   * Собирает сервер. Тот же текст уходит клиенту сам, когда он отвечает
   * «да» на приветствие, — и две сборки одного письма (в браузере и на
   * сервере) разошлись бы при первой же правке.
   */
  getClientMessage: async (
    orderId: string,
    kind: 'CONFIRMATION' | 'READY' | 'URGENT_DELIVERY',
  ): Promise<string> => {
    const { data } = await api.get<{ text: string }>(
      `/order-photo/${orderId}/client-message`,
      { params: { kind } },
    );
    return data.text;
  },

  /**
   * Положить текст в поле ввода чата клиента в Telegram — не отправляя.
   *
   * Отправляет человек сам, когда клиент ответил. Текст передаётся тот,
   * что карточка только что получила с сервера, — так в чат ложится ровно
   * то, что менеджер видел на экране.
   */
  requestTelegramDraft: async (orderId: string, text: string): Promise<void> => {
    await api.post(`/order-photo/${orderId}/telegram-draft`, { text });
  },

  getById: async (id: string): Promise<OrderPhoto> => {
    const { data } = await api.get<OrderPhoto>(`/order-photo/${id}`);
    return data;
  },

  /** Расчёт «клиент платит → отдаю → остаётся мне». Только владельцу. */
  money: async (id: string): Promise<OrderMoney | null> => {
    const { data } = await api.get<{ money: OrderMoney | null }>(`/order-photo/${id}/money`);
    return data.money;
  },

  assignExecutor: async (
    orderId: string,
    executorId: string | null,
    note?: string,
  ): Promise<OrderPhoto> => {
    const { data } = await api.patch<OrderPhoto>(`/order-photo/${orderId}/assign`, {
      executorId: executorId || null,
      note,
    });
    return data;
  },

  create: async (dto: CreateOrderDto): Promise<OrderPhoto> => {
    const { data } = await api.post<OrderPhoto>('/order-photo', dto);
    return data;
  },

  /** PDF-стикер заказа-футболки (58×40 мм). Возвращает blob для печати. */
  getStickerPdf: async (orderId: string): Promise<Blob> => {
    const { data } = await api.get<Blob>(`/order-photo/${orderId}/sticker`, {
      responseType: 'blob',
    });
    return data;
  },

  /** Клиентский PDF-стикер на пакет (58×40 мм). Доступен и исполнителю. */
  /**
   * Наклейка на пакет. У заказа с доставкой Ozon в тот же PDF следующей
   * страницей вклеена этикетка Ozon; ozonLabel — 'added', причина, почему
   * не вклеена, или null, если у заказа нет отправления Ozon.
   */
  getClientStickerPdf: async (
    orderId: string,
  ): Promise<{ blob: Blob; ozonLabel: string | null }> => {
    const res = await api.get<Blob>(
      `/order-photo/${orderId}/client-sticker`,
      { responseType: 'blob' },
    );
    const header = res.headers['x-ozon-label'] as string | undefined;
    return { blob: res.data, ozonLabel: header ? decodeURIComponent(header) : null };
  },

  /** Прикрепить ТЗ-файлы (согласованный макет + уточнения) к заказу. */
  uploadTechSpecPhotos: async (
    orderId: string,
    files: File[],
  ): Promise<OrderPhoto> => {
    const form = new FormData();
    files.forEach((file) => form.append('files', file));
    const { data } = await api.post<OrderPhoto>(
      `/order-photo/${orderId}/techspec-photo`,
      form,
    );
    return data;
  },

  /** Прикрепить одно ТЗ-фото к заказу. Оставлено для старых вызовов. */
  uploadTechSpecPhoto: async (
    orderId: string,
    file: File,
  ): Promise<OrderPhoto> => {
    return ordersApi.uploadTechSpecPhotos(orderId, [file]);
  },

  /** Просмотр прикреплённого ТЗ-файла (blob для открытия во вкладке). */
  getTechSpecPhoto: async (orderId: string, index = 0): Promise<Blob> => {
    const { data } = await api.get<Blob>(
      index === 0
        ? `/order-photo/${orderId}/techspec-photo`
        : `/order-photo/${orderId}/techspec-photo/${index}`,
      { responseType: 'blob' },
    );
    return data;
  },

  /** Отправить заказ исполнителю-партнёру (требуется прикреплённое ТЗ-фото). */
  sendToPartner: async (orderId: string): Promise<OrderPhoto> => {
    const { data } = await api.post<OrderPhoto>(`/order-photo/${orderId}/send-to-partner`);
    return data;
  },

  /** Повторно отправить футболочное ТЗ исполнителю в Telegram. */
  sendTshirtTelegram: async (orderId: string): Promise<OrderPhoto> => {
    const { data } = await api.post<OrderPhoto>(`/order-photo/${orderId}/send-tshirt-telegram`);
    return data;
  },

  update: async (id: string, dto: UpdateOrderDto): Promise<OrderPhoto> => {
    const { data } = await api.patch<OrderPhoto>(`/order-photo/${id}`, dto);
    return data;
  },

  updateStatus: async (id: string, dto: UpdateStatusDto): Promise<OrderPhoto> => {
    const { data } = await api.patch<OrderPhoto>(`/order-photo/${id}/status`, dto);
    return data;
  },

  /**
   * Отметить «Отправлен» сразу у нескольких фотозаказов из «Отгрузка создана».
   * Сервер отвечает по каждому заказу: часть может не пройти, остальные
   * при этом отмечаются (crm-new/src/order-photo/bulk-ship.ts).
   */
  bulkShip: async (ids: string[]): Promise<BulkShipResult> => {
    const { data } = await api.post<BulkShipResult>('/order-photo/bulk/ship', { ids });
    return data;
  },

  /** Назначить одного исполнителя нескольким фотозаказам без исполнителя. */
  bulkAssign: async (ids: string[], executorId: string): Promise<BulkAssignResult> => {
    const { data } = await api.post<BulkAssignResult>('/order-photo/bulk/assign', { ids, executorId });
    return data;
  },

  /**
   * Указать фактическую дату оплаты заказу, который уже оплачен, но даты не
   * имеет (работа D1). Только администратор и только один раз — сервер
   * откажет, если дата уже записана.
   */
  setPaidAt: async (id: string, clientPaidAt: string): Promise<OrderPhoto> => {
    const { data } = await api.patch<OrderPhoto>(
      `/order-photo/${id}/paid-at`,
      { clientPaidAt },
    );
    return data;
  },

  /**
   * Удалить заявку. Причина обязательна — сервер откажет без неё.
   *
   * Тело у DELETE непривычно, но уместно: причина — часть самого действия,
   * а не отдельная запись, которую можно потерять между двумя запросами.
   */
  delete: async (id: string, reason: string): Promise<void> => {
    await api.delete(`/order-photo/${id}`, { data: { reason } });
  },

  addItem: async (orderId: string, dto: CreateItemDto): Promise<OrderPhoto> => {
    const { data } = await api.post<OrderPhoto>(`/order-photo/${orderId}/items`, dto);
    return data;
  },

  /** Пересчитать фотографии в папке по ссылке клиента. */
  countCloudPhotos: async (
    orderId: string,
    replace: boolean,
  ): Promise<{ status: string; photos: number | null; applied: boolean }> => {
    const { data } = await api.post<{
      status: string;
      photos: number | null;
      applied: boolean;
    }>(`/order-photo/${orderId}/cloud-photos`, undefined, {
      params: replace ? { replace: '1' } : undefined,
      // Папка бывает большой: сервер даёт на пересчёт до 40 секунд.
      timeout: 55_000,
    });
    return data;
  },

  updateItem: async (itemId: string, dto: UpdateItemDto): Promise<OrderPhoto> => {
    const { data } = await api.patch<OrderPhoto>(`/order-photo/items/${itemId}`, dto);
    return data;
  },

  deleteItem: async (itemId: string): Promise<OrderPhoto> => {
    const { data } = await api.delete<OrderPhoto>(`/order-photo/items/${itemId}`);
    return data;
  },

  getTshirtItem: async (itemId: string): Promise<ItemTshirt> => {
    const { data } = await api.get<ItemTshirt>(`/order-photo/tshirt-items/${itemId}`);
    return data;
  },

  addTshirtItem: async (orderId: string, dto: CreateTshirtItemDto): Promise<OrderPhoto> => {
    const { data } = await api.post<OrderPhoto>(`/order-photo/${orderId}/tshirt-items`, dto);
    return data;
  },

  updateTshirtItem: async (itemId: string, dto: UpdateTshirtItemDto): Promise<OrderPhoto> => {
    const { data } = await api.patch<OrderPhoto>(`/order-photo/tshirt-items/${itemId}`, dto);
    return data;
  },

  deleteTshirtItem: async (itemId: string): Promise<OrderPhoto> => {
    const { data } = await api.delete<OrderPhoto>(`/order-photo/tshirt-items/${itemId}`);
    return data;
  },

  getCanvasItem: async (itemId: string): Promise<ItemCanvas> => {
    const { data } = await api.get<ItemCanvas>(`/order-photo/canvas-items/${itemId}`);
    return data;
  },

  addCanvasItem: async (orderId: string, dto: CreateCanvasItemDto): Promise<OrderPhoto> => {
    const { data } = await api.post<OrderPhoto>(`/order-photo/${orderId}/canvas-items`, dto);
    return data;
  },

  updateCanvasItem: async (itemId: string, dto: UpdateCanvasItemDto): Promise<OrderPhoto> => {
    const { data } = await api.patch<OrderPhoto>(`/order-photo/canvas-items/${itemId}`, dto);
    return data;
  },

  deleteCanvasItem: async (itemId: string): Promise<OrderPhoto> => {
    const { data } = await api.delete<OrderPhoto>(`/order-photo/canvas-items/${itemId}`);
    return data;
  },

  /**
   * Ручная отправка «плана дня» в рабочий чат (тот же текст, что уходит
   * автоматически в 10:00): по исполнителям — в работе/готовы + блок отгрузок.
   * Можно жать сколько угодно раз в день — утром проконтролировать, вечером
   * посмотреть сводку.
   */
  sendDailyPlan: async (): Promise<{
    empty: boolean;
    sent: boolean;
    orderCount: number;
    message: string | null;
  }> => {
    const { data } = await api.post<{
      empty: boolean;
      sent: boolean;
      orderCount: number;
      message: string | null;
    }>('/order-photo/daily-plan/run');
    return data;
  },

  /**
   * Разовая пересылка напоминаний об отзыве по ВСЕМ заказам без отметки отзыва.
   * dry=true — только посчитать, ничего не отправляя.
   */
  resendReviewReminders: async (opts: { limit?: number; dry?: boolean } = {}) => {
    const params = new URLSearchParams();
    if (opts.limit) params.set('limit', String(opts.limit));
    if (opts.dry) params.set('dry', 'true');
    const qs = params.toString();
    const { data } = await api.post<{ total: number; dryRun: boolean }>(
      `/order-photo/review-reminders/resend-all${qs ? `?${qs}` : ''}`,
    );
    return data;
  },

  retryGulianSync: async (orderId: string): Promise<{ retried: number }> => {
    const { data } = await api.post<{ retried: number }>(`/order-photo/${orderId}/retry-gulian`);
    return data;
  },

  bulkDispatch: async (orderIds: string[]): Promise<{ sent: number; failed: number }> => {
    const { data } = await api.post<{ sent: number; failed: number }>('/order-photo/bulk-dispatch', { orderIds });
    return data;
  },
};
