import { api } from './client';

export interface ClientHistory {
  orders: {
    id: string;
    numberOrder: string;
    createdAt: string;
    status: string;
    sourceOrder: string;
    productCategory: string;
    totalOrder: number;
    reviewLeft: boolean;
    reviewAskedAt: string | null;
  }[];
  reviewLeftOn: string | null;
  reviewAskedOn: { numberOrder: string; at: string } | null;
}

export const clientHistoryApi = {
  get: async (orderId: string): Promise<ClientHistory> => {
    const { data } = await api.get<ClientHistory>(`/order-photo/${orderId}/client-history`);
    return data;
  },
};
