export type EnumProductCategory = 'PHOTO' | 'TSHIRT' | 'CANVAS';

export type EnumTshirtSize = 'XS' | 'S' | 'M' | 'L' | 'XL' | 'XXL' | 'XXXL';
export type EnumPrintLocation = 'FRONT' | 'BACK' | 'FRONT_BACK' | 'SLEEVE_LEFT' | 'SLEEVE_RIGHT' | 'FULL' | 'BY_TZ';

export type EnumStatus = 'LEAD' | 'NEW' | 'APPROVAL_SENT' | 'FOLDER_STRUCTURE_CREATED' | 'IN_PROGRESS' | 'PRINTED' | 'READY' | 'SHIPMENT_CREATED' | 'DONE' | 'SENT' | 'PAID' | 'READY_FOR_REVIEW' | 'COMPLETED' | 'CANCELLED' | 'PROBLEM';

// Происхождение заказа (этап 17): WEBSITE ставит сервер заявке с сайта,
// UNKNOWN — старый заказ, чьё происхождение не доказано. Вручную выбираются
// только первые четыре.
export type EnumSourceOrder = 'AVITO' | 'OZON' | 'WB' | 'LOCAL' | 'WEBSITE' | 'UNKNOWN';

export type EnumCommunication = 'AVITO' | 'TELEGRAM' | 'MAX' | 'OZON';

export type EnumDeliveryMethod = 'YANDEX_PVZ' | 'OZON_PVZ' | 'PICKUP' | 'OZON_SELLER' | 'WB_SELLER' | 'PRODUCTION_MSK';

/** Материал холста по прайсу производства. */
export type EnumCanvasMaterial = 'SYNTHETIC' | 'COTTON';

export type EnumTypePaper = 'GLOSS' | 'MATTE';

export type EnumAccrualStatus = 'PENDING' | 'PARTIALLY_PAID' | 'PAID' | 'SETTLED' | 'REVERSED';

/** Статус отправки заказа партнёру CoolABC (внешняя печать футболок). */
export type EnumPartnerSyncStatus = 'PENDING' | 'SENT' | 'FAILED';

/** Шаблоны принта, которые выбирают в заказе футболки. */
export type TshirtTemplate = 'eyes' | 'papa-ru' | 'papa-en' | 'custom';

export interface ItemTshirt {
  id: string;
  createdAt: string;
  updatedAt: string;
  orderId: string;
  color: string;
  size: EnumTshirtSize;
  printLocation: EnumPrintLocation;
  quantity: number;
  price: number;
  pricePosition: number;
  designCost: number;
  thermalCost: number;
  blankCost: number;
  designUrl?: string | null;
  /**
   * Артикул площадки у позиции с маркетплейса («ПАПА-black-M»). Из него
   * выведены цвет, размер и принт, и по нему же позицию находят в кабинете.
   */
  marketplaceArticle?: string | null;
  /** Шаблон, выбранный руками: он главнее артикула; пусто — не выбирали. */
  template?: TshirtTemplate | null;
  designNote?: string | null;
  clientItem: boolean;
}

export interface ItemCanvas {
  id: string;
  createdAt: string;
  updatedAt: string;
  orderId: string;
  formatCanvas: string;
  /** Размер из прайса производства. Пусто у нестандартных позиций. */
  sizeKey: string | null;
  material: EnumCanvasMaterial | null;
  quantity: number;
  clientPrice: number;
  contractorPrice: number;
  pricePosition: number;
  contractorCostPosition: number;
  profitPosition: number;
  /**
   * Допы к холсту: лак и багет. У каждого своя цена поставщика и своя цена
   * клиенту, обе за штуку. Флаг отдельно от цены: доп бывает бесплатным.
   */
  varnish?: boolean;
  /** Лак матовый; без отметки — глянцевый. */
  varnishMatte?: boolean;
  varnishClientPrice?: number;
  varnishContractorPrice?: number;
  frame?: boolean;
  frameClientPrice?: number;
  frameContractorPrice?: number;
}

export interface ItemPhoto {
  id: string;
  createdAt: string;
  updatedAt: string;
  orderId: string;
  formatPaper: string;
  typePaper: EnumTypePaper;
  quantity: number;
  price: number;
  pricePosition: number;
  isFreePrice?: boolean;
  /** Печать на изделии заказчика: заготовку не покупаем, партнёру платим. */
  printOnClientItem?: boolean;
  /** Как платим партнёру за позицию: не платим / доля от маржи / % от суммы. */
  partnerPayout?: 'NONE' | 'MARGIN_SHARE' | 'REVENUE_SHARE';
  /** Ставка позиции в сотых процента; null — общая из настроек. */
  partnerRateBasisPoints?: number | null;
}

export interface OrderExecutor {
  id: string;
  username: string;
}

export interface OrderAccrualBrief {
  id: string;
  status: EnumAccrualStatus;
  salaryAmount: number;
  paidAmount: number;
  rateBasisPoints: number;
}

export interface OrderPhoto {
  id: string;
  createdAt: string;
  updatedAt: string;
  numberOrder: string;
  sourceOrder: EnumSourceOrder;
  communicationPlatform: EnumCommunication;
  urlCommunication: string;
  deliveryMethod: EnumDeliveryMethod;
  deliveryCost: number;
  /** Пункт Ozon и получатель: без них отправление не создать. */
  pickupPointId?: string | null;
  recipientName?: string | null;
  recipientPhone?: string | null;
  /** Доставка холста до двери: адрес, точка и км за МКАД. */
  recipientAddress?: string | null;
  deliveryLat?: number | null;
  deliveryLng?: number | null;
  deliveryMkadKm?: number | null;
  /** Стоимость «разработка дизайна» — входит в totalOrder (чек клиента). */
  designDevelopmentCost?: number;
  /** Плата за срочность: входит в чек клиента, но не в базу зарплаты. */
  urgencyFee?: number;
  /**
   * Скидка клиенту в рублях. Уменьшает чек и базу зарплаты исполнителя:
   * скидку делим с ним. Больше товара с дизайном сервер не примет —
   * доставку и срочность скидка не трогает.
   */
  discountAmount?: number;
  /**
   * Фактически внесённая клиентом предоплата (₽). Пока null — остаток
   * считается как ориентир 50% от суммы; после записи реальной суммы
   * остаток = totalOrder − prepaidAmount (см. computePrepayment).
   */
  prepaidAmount?: number | null;
  /** Предоплата, названная клиенту в счёте. От допов не меняется. */
  prepayAsked?: number | null;
  /** Когда счёт ушёл. Пусто — сумму запомнили при смене статуса. */
  prepayAskedAt?: string | null;
  totalOrder: number;
  status: EnumStatus;
  note?: string;
  /**
   * Фотографии клиента, загруженные на сайте: ссылка на архив.
   * Пусто — файлов нет либо заказ отгружен и исходники уже удалены.
   */
  photosArchiveUrl?: string | null;
  /**
   * Сколько фотографий обещано и сколько файлов дошло до сервера.
   *
   * Расходятся — карточка заказа краснеет целиком. Пусто — сверять
   * нечего: фотографии могли прийти мимо сайта, в переписке.
   */
  photosExpected?: number | null;
  photosArrived?: number | null;
  /** Менеджер подтвердил, что остальные снимки у нас. */
  photosResolvedAt?: string | null;
  productCategory: EnumProductCategory;
  deadline?: string | null;
  isUrgent: boolean;
  /** Свободная (договорная) цена: сумма позиции = её цене, кол-во не умножается. */
  isFreePrice?: boolean;
  /** Оставил ли клиент отзыв (отмечается вручную в списке заказов). */
  clientReviewLeft?: boolean;
  /** Когда CRM напомнила рабочей группе попросить отзыв. */
  reviewReminderNotifiedAt?: string | null;
  /** Когда оператор нажал «Отправил клиенту» под напоминанием об отзыве. */
  reviewRequestSentAt?: string | null;
  /** Кто нажал «Отправил клиенту» (Telegram-ник/имя) или «auto». */
  reviewRequestSentBy?: string | null;
  /**
   * Итог автоматической просьбы об отзыве: sent либо причина отказа
   * (privacy, not_found, blocked, flood, error). Пусто — не пробовали.
   */
  reviewRequestStatus?: string | null;
  /**
   * Telegram покупателя с площадки — второй канал рядом с чатом кабинета.
   * Хранится как «@name». Пусто — клиент в Telegram не писал.
   */
  clientTelegram?: string | null;
  /** Метки рекламы, если заказ пришёл с сайта (заявкой или по коду из мессенджера). */
  yclid?: string | null;
  utmSource?: string | null;
  clientTelegramAt?: string | null;
  /** Когда статус менялся в последний раз — по нему видно зависшие заказы. */
  statusChangedAt?: string | null;
  executorId?: string | null;
  executor?: OrderExecutor | null;
  completedAt?: string | null;
  clientPaidAt?: string | null;
  /** Модель футболки — производственные данные для исполнителя-партнёра. */
  tshirtModel?: string | null;
  /**
   * Заказ с маркетплейса на печать принта: деньги считает площадка, CRM
   * ведёт производство и макет.
   */
  isMarketplacePrint?: boolean;
  /**
   * Номер заказа на площадке (Ozon и т.п.). Им заказ и называется везде,
   * где его показывают людям: внутренний numberOrder остаётся для зарплаты,
   * задач и отчётов. Пусто у всех заказов, кроме маркетплейсных.
   */
  marketplaceOrderNumber?: string | null;
  /** Номер отправления площадки: им подписан стикер на посылке. */
  marketplacePostingNumber?: string | null;
  /** Когда покупатель забрал посылку — по данным площадки. */
  marketplaceDeliveredAt?: string | null;
  /** Почему Ozon не собрал отправление; пусто — отказа не было. */
  marketplaceShipError?: string | null;
  /** Где посылка Ozon сейчас и что об этом написали покупателю. */
  marketplaceTracking?: {
    stage: string;
    /** Статус отправления, как его назвал Ozon. */
    status?: string | null;
    shippedAt?: string | null;
    arrivedAt?: string | null;
    arrivalNoticeStatus?: string | null;
    arrivalNoticeAt?: string | null;
  } | null;
  /** Кабинет площадки, из которого заведён заказ: за ярлыком идём в него. */
  marketplaceAccountId?: string | null;
  /** Первый ТЗ-файл (оставлен для старых заказов и совместимости). */
  techSpecPhotoPath?: string | null;
  /** Все прикреплённые ТЗ-файлы (согласованный макет + уточнения). */
  techSpecPhotoPaths?: string[] | null;
  /** QR доставки Ozon для исполнителя: имя файла, null — не приложен. */
  deliveryQrFile?: string | null;
  /** Отправка заказа исполнителю-партнёру (только TSHIRT). */
  partnerSyncStatus?: EnumPartnerSyncStatus | null;
  partnerSyncError?: string | null;
  partnerSyncAt?: string | null;
  executorSentAt?: string | null;
  gulianSyncStatus?: string | null;
  gulianLastAttemptAt?: string | null;
  gulianLastSyncedAt?: string | null;
  gulianLastError?: string | null;
  gulianSettlementOrderNumber?: string | null;
  gulianPositionId?: number | null;
  gulianAppliedRevision?: number | null;
  items: ItemPhoto[];
  tshirtItems: ItemTshirt[];
  canvasItems: ItemCanvas[];
  accruals?: OrderAccrualBrief[];
  /**
   * Самая свежая версия листа согласования — для подписи в списке. Пусто,
   * если листа у заказа нет. История версий живёт в карточке.
   */
  approvals?: ApprovalBrief[];
}

/** Состояние листа согласования в списке заказов (order-approval-state.ts). */
export interface ApprovalBrief {
  version: number;
  status: EnumApprovalStatus;
  finalizedAt?: string | null;
  telegramDelivery?: {
    status: 'PENDING' | 'SENDING' | 'SENT' | 'FAILED' | 'UNKNOWN';
    sentAt?: string | null;
    errorCode?: string | null;
  } | null;
}

export interface OrdersResponse {
  data: OrderPhoto[];
  meta: {
    page: number;
    limit: number;
    quantityElements: number;
    totalPages: number;
  };
}

export interface OrdersStats {
  contextTotal: number;
  matchingTotal: number;
  activeCount: number;
  leadCount: number;
  newCount: number;
  inProgressCount: number;
  readyCount: number;
  sentUnpaidCount: number;
  sentUnpaidAmount: number | null;
  paidCount: number;
  reviewPendingCount: number | null;
  /** Напомнили в TG, но отзыв так и не отмечен — по этим стоит пройтись. */
  reviewRemindedCount: number | null;
  overdueCount: number;
  urgentCount: number;
  alertCount: number;
  byStatus: Record<EnumStatus, number>;
  byProduct: Record<EnumProductCategory, number>;
}

export interface CreateItemDto {
  formatPaper: string;
  typePaper: EnumTypePaper;
  quantity: number;
  price: number;
  isFreePrice?: boolean;
  /** Печать на изделии заказчика: включает позицию в расчёт с партнёром. */
  printOnClientItem?: boolean;
  /** Как платим партнёру за позицию: не платим / доля от маржи / % от суммы. */
  partnerPayout?: 'NONE' | 'MARGIN_SHARE' | 'REVENUE_SHARE';
  /** Ставка позиции в сотых процента; не передана — берём из настроек. */
  partnerRateBasisPoints?: number;
}

export interface CreateTshirtItemDto {
  color: string;
  size: EnumTshirtSize;
  printLocation: EnumPrintLocation;
  quantity: number;
  price: number;
  designCost?: number;
  designUrl?: string;
  designNote?: string;
  template?: TshirtTemplate | null;
  clientItem?: boolean;
}

export interface CreateCanvasItemDto {
  /** Размер из прайса. Задан — сервер сам поставит подпись и цену производства. */
  sizeKey?: string;
  material?: EnumCanvasMaterial;
  /** Нужны только для нестандартного размера, которого в прайсе нет. */
  formatCanvas?: string;
  contractorPrice?: number;
  quantity: number;
  clientPrice: number;
}

export interface UpdateCanvasItemDto {
  sizeKey?: string;
  material?: EnumCanvasMaterial;
  formatCanvas?: string;
  quantity?: number;
  clientPrice?: number;
  contractorPrice?: number;
}

export interface UpdateTshirtItemDto {
  color?: string;
  size?: EnumTshirtSize;
  printLocation?: EnumPrintLocation;
  quantity?: number;
  price?: number;
  designCost?: number;
  designUrl?: string;
  designNote?: string;
  template?: TshirtTemplate | null;
  clientItem?: boolean;
}

export interface CreateOrderDto {
  sourceOrder: EnumSourceOrder;
  communicationPlatform: EnumCommunication;
  urlCommunication: string;
  deliveryMethod: EnumDeliveryMethod;
  deliveryCost: number;
  note?: string;
  productCategory?: EnumProductCategory;
  status?: EnumStatus;
  executorId?: string | null;
  /** Свободная (договорная) цена: кол-во не умножается на цену. */
  freePrice?: boolean;
  /** Стоимость «разработка дизайна» — входит в чек, база премии менеджера. */
  designDevelopmentCost?: number;
  /** Плата за срочность: входит в чек, но не в базу зарплаты. */
  urgencyFee?: number;
  /**
   * Скидка клиенту в рублях. Уменьшает чек и базу зарплаты исполнителя:
   * скидку делим с ним. Больше товара с дизайном сервер не примет —
   * доставку и срочность скидка не трогает.
   */
  discountAmount?: number;
  /** Ручной итог заказа (если задан) — вместо расчёта из позиций. */
  customTotal?: number;
  isUrgent?: boolean;
  /**
   * Заказ с маркетплейса на печать индивидуального принта (Ozon и т.п.).
   * Включает статус «Разработка макета» и режим формы без цены/доставки.
   */
  isMarketplacePrint?: boolean;
  /** Номер заказа на площадке — им заказ называется в CRM и на согласовании. */
  marketplaceOrderNumber?: string;
  /** Модель футболки — производственные данные для исполнителя-партнёра. */
  tshirtModel?: string;
  items?: CreateItemDto[];
  tshirtItems?: CreateTshirtItemDto[];
  canvasItems?: CreateCanvasItemDto[];
}

export interface UpdateOrderDto {
  sourceOrder?: EnumSourceOrder;
  communicationPlatform?: EnumCommunication;
  urlCommunication?: string;
  deliveryMethod?: EnumDeliveryMethod;
  deliveryCost?: number;
  /** Км за МКАД у доставки холста. null — не уточнили. */
  deliveryMkadKm?: number | null;
  /** Стоимость «разработка дизайна» — входит в чек, база премии менеджера. */
  designDevelopmentCost?: number;
  /** Плата за срочность: входит в чек, но не в базу зарплаты. */
  urgencyFee?: number;
  /**
   * Скидка клиенту в рублях. Уменьшает чек и базу зарплаты исполнителя:
   * скидку делим с ним. Больше товара с дизайном сервер не примет —
   * доставку и срочность скидка не трогает.
   */
  discountAmount?: number;
  note?: string;
  isUrgent?: boolean;
  tshirtModel?: string;
  /**
   * Номер заказа на площадке. Пустая строка стирает номер — заказ снова
   * называется внутренним.
   */
  marketplaceOrderNumber?: string;
  /**
   * Фактически внесённая клиентом предоплата (₽). Записывается реальной суммой;
   * дальше остаток = totalOrder − prepaidAmount и не «уезжает» при правках.
   */
  prepaidAmount?: number | null;
  /** Клиент не платил: предоплата — снова половина нынешней суммы. */
  recalcPrepay?: boolean;
}

export interface UpdateStatusDto {
  status: EnumStatus;
  /**
   * Фактическая дата оплаты (работа D1) — только вместе со статусом PAID и
   * только пока она не зафиксирована. Не передали — сервер поставит момент
   * подтверждения, как и раньше.
   */
  clientPaidAt?: string;
}

export interface UpdateItemDto {
  formatPaper?: string;
  typePaper?: EnumTypePaper;
  quantity?: number;
  price?: number;
  isFreePrice?: boolean;
  printOnClientItem?: boolean;
  partnerPayout?: 'NONE' | 'MARGIN_SHARE' | 'REVENUE_SHARE';
  partnerRateBasisPoints?: number;
}

/**
 * MARKETPLACE_CLIENT — внешний продавец: пользуется только разделом
 * «Маркетплейсы» и только своими кабинетами. Это не сотрудник, а клиент
 * сервиса, поэтому ни заказов, ни зарплаты, ни отчётов он не видит.
 */
export type EnumRole = 'ADMIN' | 'EXECUTOR' | 'ORDER_MANAGER' | 'MARKETPLACE_CLIENT';

export interface AuthUser {
  id: string;
  username: string;
  role: EnumRole;
}

export interface LoginResponse {
  access_token: string;
  role: EnumRole;
  username: string;
}

export interface AppUser {
  id: string;
  username: string;
  role: EnumRole;
  isActive: boolean;
  rateBasisPoints: number | null;
  /** Ставка премии за разработку дизайна (сотые процента). Для менеджера. */
  designRateBasisPoints: number | null;
  telegramUsername: string | null;
  /** id темы исполнителя в рабочей группе Telegram (message_thread_id). */
  telegramTopicId: number | null;
  /**
   * Личка сотрудника в Telegram: числовой идентификатор его переписки
   * с ботом. Задачи и напоминания уходят туда — личное сообщение видно
   * сразу. Пусто — работает прежний путь: тема, затем общий чат.
   */
  telegramChatId?: string | null;
  createdAt: string;
  /** Заказов в работе — считаются до статуса «Готов» (текущая загрузка). */
  activeOrdersCount?: number;
  /** Готовых заказов, ожидающих выдачи или отправки. Загрузку не создают. */
  readyOrdersCount?: number;
  /** Заказов в работе, статус которых не менялся дольше порога. */
  stalledOrdersCount?: number;
}

/** «Старший дня» по отгрузкам — кого план дня тегает в блоке отгрузок. */
export interface ShipmentLead {
  userId: string | null;
  user: {
    id: string;
    username: string;
    role: EnumRole;
    telegramUsername: string | null;
  } | null;
}

/** Итог пачки «Отправлен» — по каждому заказу отдельно. */
export interface BulkShipResult {
  results: { id: string; numberOrder: string | null; ok: boolean; error?: string }[];
  shipped: number;
  failed: number;
}

/** Итог пачки «Назначить исполнителя». */
export interface BulkAssignResult {
  results: BulkShipResult['results'];
  assigned: number;
  failed: number;
}

export interface OrdersQuery {
  /**
   * Заказы с маркетплейсов: только они, без них или все подряд.
   * Не задан — сервер сам прячет их в списке футболок.
   */
  marketplace?: 'only' | 'exclude' | 'all';
  page?: number;
  limit?: number;
  status?: EnumStatus;
  sourceOrder?: EnumSourceOrder;
  productCategory?: EnumProductCategory;
  reviewLeft?: boolean;
  search?: string;
  /** Идентификатор исполнителя либо 'none' — заказы без исполнителя. */
  executorId?: string;
  /**
   * Порядок списка. Не задан — обычный порядок работы: активные сверху,
   * срочные выше, дальше по дате.
   */
  sort?: 'deadline' | 'total';
  dir?: 'asc' | 'desc';
  /** Самовывоз или доставка — два разных дня работы. */
  delivery?: 'pickup' | 'delivery';
  /*
   * Фильтры своего направления (02.12.2026): у фото — срочность и формат,
   * у футболок — макет и чьё изделие, у холстов — размер и опции.
   */
  urgent?: boolean;
  photoFormat?: '10x15' | '7.5x10' | 'polaroid' | 'instax' | 'a4';
  mockup?: 'none' | 'waiting' | 'approved';
  clientItem?: boolean;
  canvasSize?: string;
  canvasVarnish?: boolean;
  canvasFrame?: boolean;
}

/** Строка сводки «кто сколько тянет» для отбора по исполнителю. */
export interface ExecutorWorkload {
  id: string;
  username: string;
  role: EnumRole | null;
  isActive: boolean;
  activeCount: number;
  urgentCount: number;
  overdueCount: number;
  readyCount: number;
  activeAmount: number;
}

// ── Salary types ──────────────────────────────────────────────────────────────

export type EnumAccrualKind = 'EXECUTOR' | 'MANAGER' | 'BONUS';

export interface AccrualBrief {
  id: string;
  /** Пусто у премий: они начисляются вне заказа. */
  orderNumber: string | null;
  completedAt: string | null;
  /** За что начислено — заполняется у премий. */
  note?: string | null;
  createdAt?: string;
  urlCommunication?: string | null;
  communicationPlatform?: EnumCommunication | null;
  /** Тип начисления: исполнителю за производство или менеджеру за оформление. */
  kind?: EnumAccrualKind;
  salaryBase: number;
  rateBasisPoints: number;
  /** Только для менеджера: база и ставка премии за дизайн. */
  designBase?: number;
  designRateBasisPoints?: number;
  salaryAmount: number;
  paidAmount: number;
  debt: number;
  status: EnumAccrualStatus;
}

export interface ClosedAccrualBrief {
  id: string;
  orderNumber: string | null;
  completedAt: string | null;
  kind?: EnumAccrualKind;
  note?: string | null;
  createdAt?: string;
  salaryAmount: number;
  paidAmount: number;
  status: EnumAccrualStatus;
}

export interface RecentPayment {
  id: string;
  createdAt: string;
  amount: number;
  note?: string | null;
  paidBy: {
    id: string;
    username: string;
  };
}

export interface ExecutorSalaryData {
  id: string;
  username: string;
  /** Роль получателя — исполнитель или менеджер по оформлению. */
  role?: EnumRole;
  isActive: boolean;
  rateBasisPoints: number | null;
  ratePercent: string | null;
  /** Ставка премии за дизайн (сотые процента) — только у менеджера. */
  designRateBasisPoints?: number | null;
  totalDebt: number;
  totalPaid: number;
  pendingAccruals: AccrualBrief[];
  closedAccruals: ClosedAccrualBrief[];
  recentPayments: RecentPayment[];
}

export interface CreatePaymentDto {
  executorId: string;
  amount: number;
  note?: string;
}

export interface CreatePaymentByAccrualsDto {
  executorId: string;
  accrualIds: string[];
  note?: string;
}

export interface PaymentByAccrualsResult {
  paymentId: string;
  paidAt: string;
  totalAmount: number;
  accruals: Array<{
    id: string;
    /** Пусто у премий — они начисляются вне заказа. */
    orderNumber: string | null;
    kind?: EnumAccrualKind;
    note?: string | null;
    orderDate: string;
    totalOrder: number;
    deliveryCost: number;
    salaryBase: number;
    rateBasisPoints: number;
    salaryAmount: number;
  }>;
}

// ── Reports types ─────────────────────────────────────────────────────────────

/** Единый набор P&L-метрик за период (месяц/неделя/итог). */
export interface PnlMetrics {
  // Объём
  orderCount: number;
  photoCount: number;
  tshirtCount: number;
  canvasCount: number;
  avgCheck: number;
  // Выручка
  totalRevenue: number; // оборот (брутто)
  photoRevenue: number;
  tshirtRevenue: number;
  canvasRevenue: number;
  deliveryCost: number; // транзитная доставка
  netRevenue: number; // оборот − доставка
  // Себестоимость (материалы)
  materialsPhoto: number;
  materialsTshirt: number;
  canvasContractorCost: number;
  cogs: number; // materialsPhoto + materialsTshirt + canvasContractorCost
  grossProfit: number; // netRevenue − cogs
  // Операционные расходы
  deliverySupplies: number;
  equipment: number;
  marketing: number; // реклама, внесённая руками (Авито и прочее)
  directAds?: number; // Яндекс Директ — сам, с НДС, за вычетом бонуса
  directAdsBonus?: number; // справочно: Директ, оплаченный бонусом Яндекса
  partnerShare: number;
  partnerReward: number;
  other: number;
  operatingExpenses: number; // сумма всех операционных
  totalExpenses: number; // cogs + operatingExpenses (все расходные ордера)
  // Зарплата и итог
  salaryPaid: number; // выплачено за период — справочно, в прибыль не идёт
  salaryAccrued: number; // начислено за заказы периода — вычитается из прибыли
  netProfit: number; // заработок за вычетом всего
  margin: number; // netProfit / totalRevenue, %
  // Себестоимость, посчитанная по самим заказам
  photoMaterialCost: number; // бумага по формату позиций
  tshirtContractorCost: number; // вознаграждение партнёру
  // Доставка: взяли с клиента (deliveryCost) минус отдали перевозчику
  deliveryPaid: number;
  deliveryProfit: number;
  // Заработок по категориям — то, ради чего отчёт переделывался
  photoProfit: number;
  tshirtProfit: number;
  canvasProfit: number;
}

export interface MonthData extends PnlMetrics {
  month: number;
  label: string;
  /**
   * Футболки с маркетплейса, пришедшие в этом месяце. Только счётчик:
   * в выручку, себестоимость и прибыль они не входят — деньги считает площадка.
   */
  marketplaceTshirtOrders?: number;
}

export interface Contractors {
  /** Кто печатает футболки. */
  tshirt: string;
  /** Кто делает холсты. */
  canvas: string;
}

export interface MonthlyReport {
  year: number;
  months: MonthData[];
  totals: PnlMetrics & { marketplaceTshirtOrders?: number };
  contractors: Contractors;
}

export interface WeekData extends PnlMetrics {
  weekNum: number;
  displayStart: string;
  displayEnd: string;
}

export interface WeeklyReport {
  year: number;
  month: number;
  monthLabel: string;
  weeks: WeekData[];
  totals: PnlMetrics;
}

// ── Expense Order types ───────────────────────────────────────────────────────

export type EnumExpenseCategory = 'MATERIALS_PHOTO' | 'MATERIALS_TSHIRT' | 'DELIVERY_SUPPLIES' | 'EQUIPMENT' | 'MARKETING' | 'PARTNER_SHARE' | 'PARTNER_REWARD' | 'CANVAS_CONTRACTOR' | 'OTHER';

export const EXPENSE_CATEGORY_LABELS: Record<EnumExpenseCategory, string> = {
  MATERIALS_PHOTO: 'Материалы — Фото',
  MATERIALS_TSHIRT: 'Материалы — Футболки',
  DELIVERY_SUPPLIES: 'Упаковка / Доставка',
  EQUIPMENT: 'Оборудование',
  MARKETING: 'Реклама (кроме Директа)',
  PARTNER_SHARE: 'Доля Гриши',
  PARTNER_REWARD: 'Вознаграждение партнёру',
  CANVAS_CONTRACTOR: 'Подрядчик — Холсты',
  OTHER: 'Прочее',
};

export interface ExpenseOrder {
  id: string;
  createdAt: string;
  kind?: 'EXPENSE_ORDER' | 'SALARY_PAYMENT';
  category: EnumExpenseCategory | 'SALARY';
  amount: number;
  note?: string | null;
  createdBy: { id: string; username: string };
  salaryPaymentId?: string;
  salaryExecutor?: { id: string; username: string };
  /** Заказ-источник (для авто-расходов вроде вознаграждения партнёру). */
  order?: { id: string; numberOrder: string } | null;
}

export interface CreateExpenseDto {
  category: EnumExpenseCategory;
  amount: number;
  note?: string;
}

/* ---------- Задачи ---------- */

export type EnumTaskStatus = 'OPEN' | 'IN_PROGRESS' | 'DONE' | 'CANCELLED';
export type EnumTaskAssigneeKind = 'USER' | 'CODEX' | 'CLOUD_CODE';

export const TASK_STATUS_LABELS: Record<EnumTaskStatus, string> = {
  OPEN: 'Новая',
  IN_PROGRESS: 'В работе',
  DONE: 'Выполнена',
  CANCELLED: 'Отменена',
};

export const TASK_ASSIGNEE_KIND_LABELS: Record<EnumTaskAssigneeKind, string> = {
  USER: 'Сотрудник',
  CODEX: 'Codex',
  CLOUD_CODE: 'Claude Code',
};

/** Порядок в интерфейсе: сначала то, что ещё в работе. */
export const TASK_STATUS_FLOW: EnumTaskStatus[] = ['OPEN', 'IN_PROGRESS', 'DONE', 'CANCELLED'];

export interface Task {
  id: string;
  createdAt: string;
  updatedAt: string;
  title: string;
  description: string | null;
  status: EnumTaskStatus;
  assigneeKind: EnumTaskAssigneeKind;
  deadline: string | null;
  completedAt: string | null;
  assigneeId: string | null;
  assignee: { id: string; username: string; telegramUsername: string | null } | null;
  createdById: string;
  createdBy: { id: string; username: string };
  orderId: string | null;
  order: { id: string; numberOrder: string } | null;
  /** Сколько стоит выполнение. 0 — задача без оплаты. */
  rewardAmount?: number;
  /** Начисление, созданное при выполнении (если задача платная). */
  rewardAccrualId?: string | null;
  /** Короткий результат локального агента: что сделано и где смотреть. */
  agentSummary?: string | null;
  /** Последний пинг локального агента. */
  agentLastHeartbeatAt?: string | null;
}

export interface CreateTaskDto {
  title: string;
  description?: string;
  assigneeKind?: EnumTaskAssigneeKind;
  assigneeId?: string;
  deadline?: string;
  orderId?: string;
  /** Оплата за выполнение задачи. Начислится сотруднику при закрытии. */
  rewardAmount?: number;
  /** Короткий результат локального агента: что сделано и где смотреть. */
  agentSummary?: string;
}

export interface TaskCountResponse {
  open: number;
  overdue: number;
}

/* ---------- Avito Messenger ---------- */

export type EnumAvitoMessageDirection = 'IN' | 'OUT';

export interface AvitoLinkedOrder {
  id: string;
  numberOrder: string;
  status: EnumStatus;
}

export interface AvitoChat {
  id: string;
  createdAt: string;
  updatedAt: string;
  avitoChatId: string;
  avitoAccountId: string;
  avitoItemId: string | null;
  itemTitle: string | null;
  itemUrl: string | null;
  itemPrice: string | null;
  clientAvitoId: string | null;
  clientName: string | null;
  clientProfileUrl: string | null;
  clientAvatarUrl: string | null;
  chatCreatedAt: string | null;
  lastMessageAt: string | null;
  lastMessageText: string | null;
  lastMessageType: string | null;
  lastDirection: EnumAvitoMessageDirection | null;
  orderId: string | null;
  order?: AvitoLinkedOrder | null;
  unreadCount: number;
}

export interface AvitoMessage {
  id: string;
  createdAt: string;
  updatedAt: string;
  avitoMessageId: string;
  chatId: string;
  authorAvitoId: string | null;
  direction: EnumAvitoMessageDirection;
  type: string;
  text: string | null;
  content: unknown;
  sentAt: string;
  isRead: boolean;
  readAt: string | null;
  sentById: string | null;
  sentBy?: { id: string; username: string } | null;
}

export interface AvitoMessengerSyncResult {
  skipped?: boolean;
  chatsSynced?: number;
  messagesSynced?: number;
  errors?: string[];
}

/* ---------- Расчёт с партнёром (футболки) ---------- */

export interface PartnerSettings {
  thermalTransferCost: number;
  blankTshirtCost: number;
  partnerRateBasisPoints: number;
  /** Процент от суммы позиции для печати термотрансферов (без вычета затрат). */
  transferRateBasisPoints?: number;
  partnerName: string;
  /** Кто печатает холсты — показывается в отчёте. */
  canvasContractorName: string;
  /** Шаблон ссылки на переписку в MAX: {phone} / {phone_plus}. */
  maxLinkTemplate: string;
  /** Себестоимость фотопечати: коробка бумаги и сколько в ней листов. */
  photoBoxCost: number;
  photoSheetsPerBox: number;
  /** Сколько платим перевозчику — клиенту называем больше, разница наш заработок. */
  deliveryCostYandexPvz: number;
  /** Цена доставки Яндекс ПВЗ для клиента (по умолчанию 300). */
  deliveryPriceYandexPvz: number;
  /** Цена «ПВЗ Ozon» для клиента. */
  deliveryPriceOzonPvz?: number;
  deliveryCostOzonPvz: number;
  /** Кого всегда тегать в общем чате при заявке с сайта (через запятую). */
  leadMentionUsernames: string;
}

export interface OrderSettlement {
  materials: number;
  margin: number;
  reward: number;
  partnerProfit: number;
  ownerProfit: number;
  tshirtRevenue: number;
  rateBasisPoints: number;
}

// ── Согласование печати ──────────────────────────────────────

export type EnumApprovalSide = 'FRONT' | 'BACK';

export type EnumApprovalStatus =
  | 'DRAFT'
  | 'READY'
  | 'SENT'
  | 'APPROVED'
  | 'CHANGES_REQUESTED';

/** Шаблон мокапа: фотография изделия и калибровка зоны печати. */
export interface MockupTemplate {
  id: string;
  createdAt: string;
  updatedAt: string;
  key: string;
  title: string;
  garmentType: string;
  color: string;
  side: EnumApprovalSide;
  imageFile: string | null;
  imageWidth: number | null;
  imageHeight: number | null;
  printAreaX: number;
  printAreaY: number;
  printAreaWidth: number;
  printAreaHeight: number;
  /** Реальный размер зоны печати в миллиметрах — связь пикселей с сантиметрами. */
  printAreaWidthMm: number;
  printAreaHeightMm: number;
  isActive: boolean;
  sortOrder: number;
}

/**
 * Размещение принта на одной стороне. Координаты нормализованы: x и y — центр
 * принта в долях зоны печати, поэтому положение переживает и смену экрана,
 * и замену фотографии мокапа.
 */
export interface ApprovalSideState {
  templateKey: string;
  printFile: string | null;
  printOriginalName: string | null;
  printWidthPx: number;
  printHeightPx: number;
  widthMm: number;
  heightMm: number;
  /**
   * Экранный размер принта — доля зоны печати. Картинку тянут мышкой, а
   * widthMm/heightMm остаются записью для отчёта: раньше эти два действия
   * портили друг друга. 0 — согласование сохранено до правки, размер тогда
   * берётся из миллиметров (см. printRect).
   */
  viewWidth: number;
  viewHeight: number;
  lockRatio: boolean;
  x: number;
  y: number;
  rotation: number;
}

export interface PrintApproval {
  clientItem?: boolean;
  id: string;
  createdAt: string;
  updatedAt: string;
  orderId: string;
  /**
   * Позиция заказа, к которой относится макет. Пусто — согласование
   * создано до того, как макеты стали принадлежать позициям.
   */
  itemId?: string | null;
  item?: {
    id: string;
    color: string;
    size: EnumTshirtSize;
    quantity: number;
  } | null;
  version: number;
  status: EnumApprovalStatus;
  shirtColor: string;
  shirtSize: EnumTshirtSize;
  /** Примечание для исполнителя: клиент его не видит. */
  comment: string | null;
  sides: Partial<Record<EnumApprovalSide, ApprovalSideState>>;
  previewFile: string | null;
  /** Лист с примечанием. Пусто — примечания нет, лист один на всех. */
  partnerFile?: string | null;
  finalizedAt: string | null;
  createdBy?: { id: string; username: string } | null;
  /** Согласование правили после того, как файл был сформирован. */
  fileOutdated: boolean;
  /**
   * Стороны, которые требует сам заказ: их выбирали при оформлении.
   * Интерфейс показывает только их и не даёт сформировать лист, пока
   * обязательная сторона пустая.
   */
  requiredSides?: EnumApprovalSide[];
  /** Задаёт ли заказ стороны однозначно. Нет (печать по ТЗ) — ограничений нет. */
  strictSides?: boolean;
  /** Печать на одной стороне: её можно переставить прямо в листе. */
  canSwitchSide?: boolean;
  telegramDelivery?: ApprovalTelegramDelivery | null;
}

export interface ApprovalTelegramDelivery {
  id: string;
  /**
   * Куда ушёл макет. Telegram отправляет userbot, чат Ozon — сама CRM;
   * для карточки разница в том, как называть адресата: ник или «чат
   * покупателя» (там он не ник, а идентификатор переписки).
   */
  channel: 'TELEGRAM' | 'OZON';
  status: 'PENDING' | 'SENDING' | 'SENT' | 'FAILED' | 'UNKNOWN';
  recipient: string;
  createdAt: string;
  finalizedAt: string;
  sentAt: string | null;
  errorCode: string | null;
}

export interface CreateApprovalDto {
  orderId: string;
  /**
   * Позиция, для которой собирают макет. Не указана — сервер берёт первую
   * позицию без макета. Цвет и размер приходят из позиции, в запросе их
   * не передаём: размер и указывает, какой из заказанных футболок этот лист.
   */
  itemId?: string;
  /** Только для заказа без позиций футболок — печати на изделии клиента. */
  shirtColor?: string;
  shirtSize?: EnumTshirtSize;
  copyFromId?: string;
}

export interface UpdateApprovalDto {
  shirtColor?: string;
  shirtSize?: EnumTshirtSize;
  comment?: string;
  sides?: Partial<Record<EnumApprovalSide, ApprovalSideState>>;
  status?: EnumApprovalStatus;
}

// ── Генератор карточек Ozon ──────────────────────────────────

/** Прямоугольник в пикселях шаблона. */
export interface CardRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Шаблон карточки: готовая композиция с футболкой, фоном и инфографикой. */
export interface ImageCardTemplate {
  id: string;
  createdAt: string;
  updatedAt: string;
  title: string;
  /** Ключ цвета изделия: black, white. */
  shirtColor: string;
  templateFile: string | null;
  canvasWidth: number;
  canvasHeight: number;
  placementArea: Partial<CardRect>;
  safeArea: Partial<CardRect> | null;
  /** Растёт при каждой замене картинки или области размещения. */
  version: number;
  active: boolean;
}

export type CardMode = 'BLACK' | 'WHITE' | 'BOTH';

export type EnumCardBatchStatus =
  | 'DRAFT'
  | 'PROCESSING'
  | 'REVIEW'
  | 'FINALIZING'
  | 'COMPLETED'
  | 'FAILED';

export type EnumSourceAssetStatus = 'PENDING' | 'PROCESSING' | 'READY' | 'ERROR';

export interface ImageCardBatchSettings {
  mode?: CardMode;
  removeWhiteBackground?: boolean;
  autoPlacement?: boolean;
  templateIds?: string[];
}

/** Один загруженный макет принта. */
export interface ImageCardSource {
  id: string;
  createdAt: string;
  batchId: string;
  originalName: string;
  /** Очищенное имя, из которого строятся имена итоговых файлов. */
  baseName: string;
  sourceType: string;
  sourceFile: string;
  widthPx: number;
  heightPx: number;
  hasAlpha: boolean;
  status: EnumSourceAssetStatus;
  errorMessage: string | null;
}

export interface ImageCardBatchProgress {
  total: number;
  ready: number;
  failed: number;
  pending: number;
  done: number;
}

/** Сводка по пачке — то, что показывается отчётом. */
export interface ImageCardBatchReport {
  sourcesTotal: number;
  sourcesReady: number;
  sourcesFailed: number;
  cardsExpected: number;
  cardsTotal: number;
  generated: number;
  reviewRequired: number;
  approved: number;
  finalized: number;
  failed: number;
  skipped: number;
}

export interface ImageCardBatch {
  id: string;
  createdAt: string;
  updatedAt: string;
  title: string;
  status: EnumCardBatchStatus;
  settings: ImageCardBatchSettings;
  completedAt: string | null;
  createdBy?: { id: string; username: string } | null;
  sources?: ImageCardSource[];
  progress?: ImageCardBatchProgress;
  report?: ImageCardBatchReport;
  _count?: { sources: number; cards: number };
}

export type EnumGeneratedCardStatus =
  | 'GENERATED'
  | 'REVIEW_REQUIRED'
  | 'APPROVED'
  | 'FINALIZED'
  | 'ERROR'
  | 'SKIPPED';

/** Положение принта в долях области размещения. */
export interface CardTransform {
  x: number;
  y: number;
  scale: number;
  rotation: number;
}

export interface ImageCardGenerated {
  id: string;
  createdAt: string;
  updatedAt: string;
  batchId: string;
  sourceId: string;
  templateId: string;
  shirtColor: string;
  status: EnumGeneratedCardStatus;
  transform: Partial<CardTransform>;
  removeWhiteBackground: boolean;
  previewFile: string | null;
  finalFile: string | null;
  /** Почему карточку стоит посмотреть либо что с ней пошло не так. */
  note: string | null;
  /** Снимок шаблона на момент сборки: им карточка и рисуется. */
  templateSnapshot?: Record<string, unknown>;
  source: {
    id: string;
    originalName: string;
    baseName: string;
    widthPx: number;
    heightPx: number;
  };
}

// ── Корзина удалённых заказов ───────────────────────────────────────────────

/**
 * Запись корзины: удалённый заказ, причина и сколько осталось на возврат.
 *
 * Снимок заказа сюда не приходит намеренно: у большого заказа он весит
 * сотни килобайт, а списку нужны только номер, причина и срок.
 */
export interface DeletedOrder {
  id: string;
  deletedAt: string;
  /** Причина словами — её пишет тот, кто удаляет. */
  reason: string;
  deletedById: string | null;
  deletedByName: string | null;
  /** Идентификатор удалённого заказа: он же вернётся при восстановлении. */
  orderId: string;
  numberOrder: string;
  status: EnumStatus;
  sourceOrder: EnumSourceOrder;
  productCategory: EnumProductCategory;
  totalOrder: number;
  orderCreatedAt: string | null;
  /** До этого момента заказ можно вернуть. */
  purgeAfter: string | null;
  purgedAt: string | null;
  restoredAt: string | null;
  restoredById: string | null;
  restoredByName: string | null;
  /** Сколько дней осталось на возврат. null — срока не было. */
  daysLeft: number | null;
  canRestore: boolean;
  /** Почему вернуть нельзя. Заполнено, когда canRestore = false. */
  restoreBlockedReason: string | null;
}

export interface DeletedOrdersResponse {
  data: DeletedOrder[];
  meta: {
    page: number;
    limit: number;
    quantityElements: number;
    totalPages: number;
    /** Срок хранения снимка в днях — его показываем человеку. */
    retentionDays: number;
  };
}

export interface DeletedOrdersQuery {
  page?: number;
  limit?: number;
  search?: string;
  sourceOrder?: EnumSourceOrder;
  productCategory?: EnumProductCategory;
  /** Показать и разобранное: восстановленное и просроченное. */
  includeHandled?: boolean;
}

export interface RestoreOrderResult {
  message: string;
  data: OrderPhoto;
  /**
   * Что при возврате пошло не совсем гладко: сменился номер, снят ключ
   * заявки, не вернулись выплаченные начисления. Пустой массив — всё
   * вернулось как было.
   */
  warnings: string[];
}
