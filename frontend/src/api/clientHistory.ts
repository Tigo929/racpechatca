import { api } from './client';

export interface ClientHistoryOrder {
    id: string;
    numberOrder: string;
    createdAt: string;
    status: string;
    sourceOrder: string;
    productCategory: string;
    totalOrder: number;
    reviewLeft: boolean;
    reviewAskedAt: string | null;
}

export interface ClientHistory {
  /** Прошлые заказы (с прошлых дней) — «клиент уже заказывал». */
  orders: ClientHistoryOrder[];
  /** Заказы того же дня и более поздние — не история, просто рядом. */
  nearby?: ClientHistoryOrder[];
  reviewLeftOn: string | null;
  reviewAskedOn: { numberOrder: string; at: string } | null;
}

export const clientHistoryApi = {
  get: async (orderId: string): Promise<ClientHistory> => {
    const { data } = await api.get<ClientHistory>(`/order-photo/${orderId}/client-history`);
    return data;
  },
};
