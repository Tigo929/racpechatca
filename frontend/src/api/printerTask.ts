import { api } from './client';

/** Задание подрядчику по холстам: текст + файлы, уходит через greeter. */
export interface PrinterTask {
  id: string;
  createdAt: string;
  recipient: string;
  /** direct — в личку, chat — в беседу с подрядчиком. */
  channel?: string;
  /** queued — ждёт отправки; sending — бот шлёт файлы; sent — ушло; иначе причина отказа. */
  status: string;
  sentAt: string | null;
  fileCount: number;
  /** Ссылка на папку заказа, ушедшая в тексте. */
  folderUrl?: string | null;
  text: string;
}

/** Папка заказа в «4холсты» на Яндекс.Диске. Отправлять можно только ready. */
export interface CanvasFolder {
  state: 'ready' | 'missing' | 'empty' | 'duplicate' | 'error';
  name: string | null;
  files: string[];
  bytes: number;
  url: string | null;
  /** Строка со ссылкой в тексте задания. */
  line: string | null;
  /** Почему отправить нельзя. */
  problem: string | null;
}

/** Что передать подрядчику вместе с холстом. */
export interface ContractorDetails {
  name: string;
  phone: string;
  address: string;
  /** Когда удобно клиенту — словами. */
  wish: string;
  /** Сколько подрядчик берёт с клиента при получении, ₽. */
  collect: number;
}

/** Куда отправить задание. */
export type PrinterTaskChannel = 'direct' | 'chat' | 'test';

/** Что подрядчик отметил кнопками в беседе и сколько ему платить. */
export interface ContractorDeal {
  chatTitle: string;
  /** Беседа для проверки: статус заказа по кнопкам не меняется. */
  test: boolean;
  readyAt: string | null;
  readyBy: string | null;
  deliveredAt: string | null;
  deliveredBy: string | null;
  paidTo: 'CONTRACTOR' | 'OWNER' | 'NONE' | null;
  paidAmount: number | null;
  paidAt: string | null;
  paidBy: string | null;
  /** Сколько подрядчик должен взять с клиента сейчас. */
  due: number;
  /** Холст клиенту отдаёт подрядчик. */
  handsOver: boolean;
  photoCount: number;
  photoUrl: string | null;
  messageUrl: string | null;
  bill: {
    cost: number;
    delivery: number;
    taken: number;
    /** Сколько заплатить подрядчику. Меньше нуля — должен он. */
    owed: number;
    /** Сумма доставки, вписанная руками. null — по обычному тарифу. */
    deliveryOverride: number | null;
    paid: boolean;
  };
}

export interface ContractorDealPatch {
  collect?: number;
  paidInFull?: boolean;
  deliveryCost?: number | null;
}

export interface PrinterTaskOverview {
  recipient: string;
  /** Способ получения заказа: от него зависят поля окна. */
  deliveryMethod: string | null;
  /** Км за МКАД. */
  deliveryMkadKm?: number | null;
  /** Заказ ещё не у подрядчика: про папку с макетами стоит напомнить. */
  beforeContractor?: boolean;
  /** Что печатать: номер, холсты, материал, допы. */
  draftText: string;
  /** Поля окна: сохранённые или найденные в заявке. */
  details: ContractorDetails;
  totalOrder: number;
  /** null — предоплату в заказе не записали. */
  prepaidAmount: number | null;
  /** Предоплата, названная клиенту в счёте. */
  prepayAsked: number | null;
  /** Сколько велели взять с клиента. null — задание ещё не отправляли. */
  contractorCollect: number | null;
  /** Остаток по заказу на сейчас: сумма заказа минус предоплата. */
  rest?: number;
  tasks: PrinterTask[];
  /** Подключённые беседы: рабочая и для проверки. */
  chats?: { mode: 'LIVE' | 'TEST'; title: string }[];
  /** null — в беседу этот заказ не отправляли. */
  deal?: ContractorDeal | null;
}

export const printerTaskApi = {
  overview: async (orderId: string): Promise<PrinterTaskOverview> => {
    const { data } = await api.get<PrinterTaskOverview>(
      `/order-photo/printer-task/order/${orderId}`,
    );
    return data;
  },
  create: async (
    orderId: string,
    text: string,
    details?: ContractorDetails,
    withFolder = false,
    channel: PrinterTaskChannel = 'direct',
  ): Promise<{ id: string }> => {
    const { data } = await api.post<{ id: string }>(
      `/order-photo/printer-task/order/${orderId}`,
      {
        text,
        ...(details ? { details } : {}),
        ...(withFolder ? { withFolder } : {}),
        ...(channel !== 'direct' ? { channel } : {}),
      },
    );
    return data;
  },
  /** Заказ уже в беседе: бот сам поправит в ней сумму и расчёт. */
  patchDeal: async (orderId: string, patch: ContractorDealPatch): Promise<ContractorDeal> => {
    const { data } = await api.patch<ContractorDeal>(
      `/order-photo/printer-task/order/${orderId}/deal`,
      patch,
    );
    return data;
  },
  folder: async (orderId: string): Promise<CanvasFolder> => {
    const { data } = await api.get<CanvasFolder>(
      `/order-photo/printer-task/order/${orderId}/folder`,
    );
    return data;
  },
  /** Открыть папку по ссылке: сервер сам сверит её номер с заказом. */
  folderLink: async (orderId: string): Promise<{ url: string; line: string }> => {
    const { data } = await api.post<{ url: string; line: string }>(
      `/order-photo/printer-task/order/${orderId}/folder-link`,
    );
    return data;
  },
  addFile: async (taskId: string, file: File): Promise<void> => {
    const form = new FormData();
    form.append('file', file, file.name);
    await api.post(`/order-photo/printer-task/${taskId}/file`, form, {
      timeout: 300_000,
    });
  },
  submit: async (taskId: string): Promise<PrinterTask> => {
    const { data } = await api.post<PrinterTask>(
      `/order-photo/printer-task/${taskId}/submit`,
    );
    return data;
  },
};
