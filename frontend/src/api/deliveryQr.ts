import { api } from './client';

const url = (orderId: string) => `/order-photo/${orderId}/delivery-qr`;

/** QR доставки Ozon в заявке исполнителю: его портал забирает этот файл. */
export const deliveryQrApi = {
  upload: async (orderId: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return (await api.post<{ deliveryQrFile: string }>(url(orderId), form)).data;
  },
  remove: async (orderId: string) =>
    (await api.delete<{ deliveryQrFile: null }>(url(orderId))).data,
  file: async (orderId: string) =>
    (await api.get<Blob>(url(orderId), { responseType: 'blob' })).data,
};
