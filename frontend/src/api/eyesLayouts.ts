import { api } from './client';

/** Макет «Глаза», как он хранится при заказе. */
export interface EyesLayout {
  id: string;
  createdAt: string;
  updatedAt: string;
  orderId: string;
  itemId: string | null;
  /** Раскладка. Разбирает её редактор: parseEyesState в eyes-state.ts. */
  state: unknown;
  photoFile: string | null;
  photoWidth: number | null;
  photoHeight: number | null;
}

const BASE = '/order-photo-eyes';

export const eyesLayoutsApi = {
  list: async (orderId: string): Promise<EyesLayout[]> =>
    (await api.get<EyesLayout[]>(BASE, { params: { orderId } })).data,

  create: async (orderId: string, itemId?: string): Promise<EyesLayout> =>
    (await api.post<EyesLayout>(BASE, { orderId, itemId })).data,

  save: async (id: string, state: object): Promise<EyesLayout> =>
    (await api.patch<EyesLayout>(`${BASE}/${id}`, { state })).data,

  remove: async (id: string): Promise<void> => {
    await api.delete(`${BASE}/${id}`);
  },

  uploadPhoto: async (id: string, file: File): Promise<EyesLayout> => {
    const form = new FormData();
    form.append('file', file);
    return (await api.post<EyesLayout>(`${BASE}/${id}/photo`, form)).data;
  },

  fetchPhoto: async (id: string): Promise<Blob> =>
    (await api.get(`${BASE}/${id}/photo`, { responseType: 'blob' })).data as Blob,

  fetchFont: async (weight: string): Promise<ArrayBuffer> =>
    (await api.get(`${BASE}/fonts/${weight}`, { responseType: 'arraybuffer' }))
      .data as ArrayBuffer,
};
