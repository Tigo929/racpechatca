import { api } from './client';

/** Задание подрядчику по холстам: текст + файлы, уходит через greeter. */
export interface PrinterTask {
  id: string;
  createdAt: string;
  recipient: string;
  /** queued — ждёт отправки; sent — ушло; иначе причина отказа. */
  status: string;
  sentAt: string | null;
  fileCount: number;
  text: string;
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

export interface PrinterTaskOverview {
  recipient: string;
  /** Способ получения заказа: от него зависят поля окна. */
  deliveryMethod: string | null;
  /** Км за МКАД. */
  deliveryMkadKm?: number | null;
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
  tasks: PrinterTask[];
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
  ): Promise<{ id: string }> => {
    const { data } = await api.post<{ id: string }>(
      `/order-photo/printer-task/order/${orderId}`,
      { text, ...(details ? { details } : {}) },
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
