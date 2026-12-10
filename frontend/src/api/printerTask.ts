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

export interface PrinterTaskOverview {
  recipient: string;
  /** Способ получения заказа: при PRODUCTION_MSK окно просит вписать адрес. */
  deliveryMethod: string | null;
  draftText: string;
  tasks: PrinterTask[];
}

export const printerTaskApi = {
  overview: async (orderId: string): Promise<PrinterTaskOverview> => {
    const { data } = await api.get<PrinterTaskOverview>(
      `/order-photo/printer-task/order/${orderId}`,
    );
    return data;
  },
  create: async (orderId: string, text: string): Promise<{ id: string }> => {
    const { data } = await api.post<{ id: string }>(
      `/order-photo/printer-task/order/${orderId}`,
      { text },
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
