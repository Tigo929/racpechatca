import type {
  CreateApprovalDto,
  ApprovalTelegramDelivery,
  EnumApprovalSide,
  MockupTemplate,
  PrintApproval,
  UpdateApprovalDto,
} from '../types/index';
import { api } from './client';

/** Для кого лист: у исполнителя на нём есть красное примечание. */
export type SheetReader = 'client' | 'partner';

export const approvalsApi = {
  sendTelegram: async (id: string): Promise<ApprovalTelegramDelivery> => {
    const { data } = await api.post<ApprovalTelegramDelivery>(`/order-photo-approvals/${id}/send-telegram`);
    return data;
  },
  list: async (orderId: string): Promise<PrintApproval[]> => {
    const { data } = await api.get<PrintApproval[]>('/order-photo-approvals', {
      params: { orderId },
    });
    return data;
  },

  get: async (id: string): Promise<PrintApproval> => {
    const { data } = await api.get<PrintApproval>(`/order-photo-approvals/${id}`);
    return data;
  },

  create: async (dto: CreateApprovalDto): Promise<PrintApproval> => {
    const { data } = await api.post<PrintApproval>('/order-photo-approvals', dto);
    return data;
  },

  update: async (id: string, dto: UpdateApprovalDto): Promise<PrintApproval> => {
    const { data } = await api.patch<PrintApproval>(`/order-photo-approvals/${id}`, dto);
    return data;
  },

  remove: async (id: string): Promise<void> => {
    await api.delete(`/order-photo-approvals/${id}`);
  },

  /** Печать на другой стороне: меняется в заказе, принт переезжает с ней. */
  switchSide: async (
    id: string,
    side: EnumApprovalSide,
  ): Promise<PrintApproval> => {
    const { data } = await api.post<PrintApproval>(
      `/order-photo-approvals/${id}/side/${side}`,
    );
    return data;
  },

  uploadPrint: async (
    id: string,
    side: EnumApprovalSide,
    file: File,
    /*
     * Настоящий размер макета, если отправитель его знает. PDF браузер
     * разбирает у себя и шлёт уже картинку — размер страницы после этого
     * не восстановить, поэтому он едет рядом с файлом.
     */
    size?: { widthMm: number; heightMm: number } | null,
  ): Promise<PrintApproval> => {
    const form = new FormData();
    form.append('file', file);
    if (size) {
      form.append('widthMm', String(size.widthMm));
      form.append('heightMm', String(size.heightMm));
    }
    const { data } = await api.post<PrintApproval>(
      `/order-photo-approvals/${id}/print/${side}`,
      form,
    );
    return data;
  },

  removePrint: async (
    id: string,
    side: EnumApprovalSide,
  ): Promise<PrintApproval> => {
    const { data } = await api.delete<PrintApproval>(
      `/order-photo-approvals/${id}/print/${side}`,
    );
    return data;
  },

  /**
   * Файл принта. Именно запросом, а не адресом в <img src>: картинки браузер
   * тянет без заголовка Authorization, и защищённый эндпоинт ответил бы 401.
   */
  fetchPrint: async (id: string, side: EnumApprovalSide): Promise<Blob> => {
    const { data } = await api.get(`/order-photo-approvals/${id}/print/${side}`, {
      responseType: 'blob',
    });
    return data as Blob;
  },

  /** Предпросмотр листа: рисуется на сервере и никуда не сохраняется. */
  preview: async (id: string, reader: SheetReader): Promise<Blob> => {
    const { data } = await api.post(`/order-photo-approvals/${id}/preview`, null, {
      params: { reader },
      responseType: 'blob',
    });
    return data as Blob;
  },

  finalize: async (id: string): Promise<PrintApproval> => {
    const { data } = await api.post<PrintApproval>(`/order-photo-approvals/${id}/finalize`);
    return data;
  },

  /** Готовый файл вместе с именем из заголовка Content-Disposition. */
  download: async (
    id: string,
    reader: SheetReader,
  ): Promise<{ blob: Blob; filename: string }> => {
    const response = await api.get(`/order-photo-approvals/${id}/file`, {
      params: { reader },
      responseType: 'blob',
    });
    const disposition = String(response.headers['content-disposition'] ?? '');
    const match = /filename\*=UTF-8''([^;]+)/.exec(disposition);
    return {
      blob: response.data as Blob,
      filename: match ? decodeURIComponent(match[1]) : 'Согласование.png',
    };
  },
};

export const mockupsApi = {
  list: async (): Promise<MockupTemplate[]> => {
    const { data } = await api.get<MockupTemplate[]>('/order-photo-mockup-templates');
    return data;
  },

  update: async (
    id: string,
    dto: Partial<MockupTemplate>,
  ): Promise<MockupTemplate> => {
    const { data } = await api.patch<MockupTemplate>(
      `/order-photo-mockup-templates/${id}`,
      dto,
    );
    return data;
  },

  uploadImage: async (id: string, file: File): Promise<MockupTemplate> => {
    const form = new FormData();
    form.append('file', file);
    const { data } = await api.post<MockupTemplate>(
      `/order-photo-mockup-templates/${id}/image`,
      form,
    );
    return data;
  },

  /** Фотография шаблона — запросом с токеном, как и принт. */
  fetchImage: async (id: string): Promise<Blob> => {
    const { data } = await api.get(`/order-photo-mockup-templates/${id}/image`, {
      responseType: 'blob',
    });
    return data as Blob;
  },
};
