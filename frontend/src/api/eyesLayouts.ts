import { api } from './client';

/** «Глаза» — одно фото полосой, «Папа» — четыре фото в буквах. */
export type LayoutKind = 'eyes' | 'papa';

/** О чём просим клиента. У кастома редактора нет: печатаем фото как есть. */
export type AskKind = LayoutKind | 'custom';

/** Фото для буквы. Какое в какой стоит — в раскладке. */
export interface LetterPhotoFile {
  id: string;
  width: number;
  height: number;
}

/** Макет, как он хранится при заказе. */
export interface EyesLayout {
  id: string;
  createdAt: string;
  updatedAt: string;
  orderId: string;
  itemId: string | null;
  kind: LayoutKind;
  /** Раскладка. Разбирает её редактор: parseEyesState или parsePapaState. */
  state: unknown;
  photoFile: string | null;
  photoWidth: number | null;
  photoHeight: number | null;
}

const BASE = '/order-photo-eyes';

/** Просьба клиенту прислать данные для макета. */
export interface LayoutAsk {
  id: string;
  /** queued, sending, sent, flood; unknown — итог неизвестен; иначе отказ. */
  status: string;
  at: string;
}

export interface LayoutAskOverview {
  /** Ник клиента; null — Telegram в заказе не записан. */
  telegram: string | null;
  text: string;
  last: LayoutAsk | null;
}

export const eyesLayoutsApi = {
  askOverview: async (
    orderId: string,
    kind: AskKind,
  ): Promise<LayoutAskOverview> =>
    (
      await api.get<LayoutAskOverview>(`${BASE}/ask`, {
        params: { orderId, kind },
      })
    ).data,

  /** Отправить клиенту в Telegram список нужного для макета. */
  ask: async (orderId: string, kind: AskKind): Promise<LayoutAsk> =>
    (await api.post<LayoutAsk>(`${BASE}/ask`, { orderId, kind })).data,

  list: async (orderId: string): Promise<EyesLayout[]> =>
    (await api.get<EyesLayout[]>(BASE, { params: { orderId } })).data,

  create: async (
    orderId: string,
    kind: LayoutKind,
    itemId?: string,
  ): Promise<EyesLayout> =>
    (await api.post<EyesLayout>(BASE, { orderId, itemId, kind })).data,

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

  addLetterPhoto: async (id: string, file: File): Promise<LetterPhotoFile> => {
    const form = new FormData();
    form.append('file', file);
    return (await api.post<LetterPhotoFile>(`${BASE}/${id}/photos`, form)).data;
  },

  fetchLetterPhoto: async (id: string, photoId: string): Promise<Blob> =>
    (await api.get(`${BASE}/${id}/photos/${photoId}`, { responseType: 'blob' }))
      .data as Blob,

  fetchFont: async (weight: string): Promise<ArrayBuffer> =>
    (await api.get(`${BASE}/fonts/${weight}`, { responseType: 'arraybuffer' }))
      .data as ArrayBuffer,
};
