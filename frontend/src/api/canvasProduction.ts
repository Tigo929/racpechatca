import { api } from './client';
import type { EnumCanvasMaterial } from '../types/index';

/**
 * Прайс производства на холст: две колонки одной таблицы. Закрыт ролью
 * ADMIN — это условия договора, не витрина.
 *
 * Розницу называем клиенту. Сколько отдаём производству — решает рубильник
 * месяца (03.12.2026): 10+ заказов холстов передано подрядчику — опт,
 * меньше — «розница минус 20 %».
 *
 * Себестоимость считает сервер и отдаёт готовой: пересчитывать её
 * в браузере нельзя — разойдётся с тем, что запишется в заказ.
 */

export interface CanvasProductionSize {
  key: string;
  label: string;
  widthCm: number;
  heightCm: number;
  /** Розница производства по материалам — она же цена клиенту. */
  retail: Record<EnumCanvasMaterial, number>;
  /** Оптовые цены по материалам — они же наш долг. */
  wholesale: Record<EnumCanvasMaterial, number>;
  /** Сколько должны производству в текущем режиме месяца — считает сервер. */
  cost: Record<EnumCanvasMaterial, number>;
  /**
   * Цена для клиента — та, что стоит на сайте.
   *
   * Из единственного источника цены: сайт читает тот же список. По ней
   * подставляется «клиент / шт» при смене размера, чтобы заказ не
   * расходился с витриной. `null` — размера нет в витринном прайсе,
   * подставлять нечего.
   */
  clientPrice: number | null;
  /**
   * Цена клиенту по материалам — её и подставляет форма заявки.
   * Синтетика = цена сайта; хлопок = розница производства с той же наценкой.
   * Необязательна: старый сервер её не присылает — тогда берём retail.
   */
  client?: Record<EnumCanvasMaterial, number>;
}

/** Рубильник месяца: сколько заказов холстов передано и какой режим цены. */
export interface CanvasMonthRegime {
  month: string;
  passedOrders: number;
  threshold: number;
  regime: 'WHOLESALE' | 'RETAIL_MINUS_20';
  label: string;
  /** Цену на месяц назначил подрядчик: счётчик заказов на неё не влияет. */
  fixed?: boolean;
}

export interface CanvasProductionPricing {
  /** Есть у сервера с рубильником (с 03.12.2026). */
  regime?: CanvasMonthRegime;
  delivery: { cost: number; price: number };
  materialLabels: Record<EnumCanvasMaterial, string>;
  sizes: CanvasProductionSize[];
}

export const canvasProductionApi = {
  pricing: async (): Promise<CanvasProductionPricing> => {
    const { data } = await api.get<CanvasProductionPricing>('/canvas/production/pricing');
    return data;
  },
  regime: async (): Promise<CanvasMonthRegime> => {
    const { data } = await api.get<CanvasMonthRegime>('/canvas/production/regime');
    return data;
  },
};
