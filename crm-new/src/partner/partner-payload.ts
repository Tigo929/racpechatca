import {
  EnumDeliveryMethod,
  EnumPrintLocation,
  EnumPrintType,
} from 'src/generated/prisma/enums';
import { settleOrder } from './partner-settlement';
import { toPartnerStatus } from './partner-status';
import { getTechSpecPaths } from './tech-spec-paths';
import {
  freePayoutMode,
  isPartnerFreePosition,
  settlementPositions,
  type PartnerPayout,
} from './settlement-positions';
import { computePrepayment } from 'src/order-photo/prepayment';

// Человекочитаемые метки — дублируем к кодам, чтобы производство не ошиблось.
export const PRINT_LOCATION_LABELS: Record<EnumPrintLocation, string> = {
  FRONT: 'Грудь',
  BACK: 'Спина',
  FRONT_BACK: 'Двусторонняя',
  SLEEVE_LEFT: 'Левый рукав',
  SLEEVE_RIGHT: 'Правый рукав',
  FULL: 'Полная запечатка',
  BY_TZ: 'По ТЗ',
};

export const PRINT_TYPE_LABELS: Record<EnumPrintType, string> = {
  DTF: 'DTF',
  DTG: 'DTG',
  SILK: 'Шелкография',
  SUBLIMATION: 'Сублимация',
};

export interface PartnerOrderForPayload {
  id: string;
  numberOrder: string;
  note: string | null;
  status: string;
  totalOrder: number | null;
  prepaidAmount: number | null;
  prepayAsked?: number | null;
  deliveryMethod: string;
  techSpecPhotoPath: string | null;
  techSpecPhotoPaths?: string[] | null;
  tshirtItems: {
    color: string;
    size: string;
    printLocation: EnumPrintLocation;
    printType: EnumPrintType;
    quantity: number;
    price: number;
    pricePosition: number;
    designCost: number;
    thermalCost: number;
    blankCost: number;
    // Изделие клиента (клиент принёс своё) — со склада партнёра НЕ списывается.
    clientItem: boolean;
  }[];
  // Свободные позиции. Партнёру нужны те, за которые ему платят: печать по
  // изделию заказчика и печать термотрансферов. Остальные свободные (кружка,
  // багет) партнёра не касаются.
  items?:
    | {
        formatPaper: string;
        quantity: number;
        pricePosition: number;
        printOnClientItem: boolean;
        thermalCost: number;
        partnerPayout?: PartnerPayout | null;
        partnerRateBasisPoints?: number | null;
      }[]
    | null;
}

/**
 * Чистый контракт заказа для исполнителя-партнёра.
 *
 * ВАЖНО про суммы: `order_total` — ПОЛНАЯ сумма заказа (все позиции, включая
 * свободные и доставку). `items` — ТОЛЬКО футболочные позиции для производства,
 * поэтому сумма line_total по items может быть МЕНЬШЕ order_total. Партнёр —
 * пункт самовывоза, ему нужен полный чек: order_total / prepaid / balance_due.
 */
export function buildPartnerOrderPayload(
  order: PartnerOrderForPayload,
  baseUrl: string,
  partnerRateBasisPoints: number,
) {
  const total = order.totalOrder ?? 0;
  // Фактическая предоплата, если записана; иначе названная в счёте.
  const { prepaid, balanceDue } = computePrepayment(
    total,
    order.prepaidAmount,
    order.prepayAsked,
  );
  const isPickup = order.deliveryMethod === EnumDeliveryMethod.PICKUP;
  const base = baseUrl.replace(/\/+$/, '');
  const techSpecUrls = getTechSpecPaths(order).map((_, index) =>
    index === 0
      ? `${base}/partner/orders/${order.id}/techspec-photo`
      : `${base}/partner/orders/${order.id}/techspec-photo/${index}`,
  );

  // Складская сводка для партнёра: сколько заготовок и каких (цвет+размер) нужно
  // списать. Агрегируем по цвету+размеру; изделия клиента выделяем флагом
  // client_item — их со склада партнёра списывать не нужно.
  const totalQuantity = order.tshirtItems.reduce((s, i) => s + i.quantity, 0);
  const stockMap = new Map<
    string,
    { color: string; size: string; client_item: boolean; quantity: number }
  >();
  for (const i of order.tshirtItems) {
    const key = `${i.color}|${i.size}|${String(i.clientItem)}`;
    const bucket = stockMap.get(key);
    if (bucket) bucket.quantity += i.quantity;
    else
      stockMap.set(key, {
        color: i.color,
        size: i.size,
        client_item: i.clientItem,
        quantity: i.quantity,
      });
  }
  const stockBreakdown = [...stockMap.values()];

  // Расчёт с партнёром: сколько он зарабатывает с этого заказа. Считаем тем же
  // модулем, что и внутренний учёт, — цифры у обеих сторон совпадают.
  const settlement = settleOrder(
    settlementPositions(order),
    partnerRateBasisPoints,
  );

  return {
    order_number: order.numberOrder,
    status: toPartnerStatus(order.status),
    note: order.note ?? null,
    items: [
      ...order.tshirtItems.map((i) => ({
        color: i.color,
        size: i.size,
        print_location: i.printLocation,
        print_location_label: PRINT_LOCATION_LABELS[i.printLocation] ?? null,
        print_type: i.printType,
        print_type_label: PRINT_TYPE_LABELS[i.printType] ?? null,
        quantity: i.quantity,
        price_per_piece: i.price,
        line_total: i.price * i.quantity,
        client_item: i.clientItem,
      })),
      // Работы без нашей футболки. Цвета и размера нет, поэтому поля футболки
      // пустые, а client_item всегда true — со склада партнёра ничего не
      // списывается. Печать термотрансферов отличается подписью: изделия там
      // нет вовсе, и «Изделие заказчика» сбивало бы исполнителя с толку.
      ...(order.items ?? []).filter(isPartnerFreePosition).map((i) => ({
        color: null,
        size: null,
        print_location: null,
        print_location_label:
          freePayoutMode(i) === 'REVENUE_SHARE'
            ? 'Термотрансфер'
            : 'Изделие заказчика',
        print_type: null,
        print_type_label: i.formatPaper,
        quantity: i.quantity,
        // Свободная цена: итог за позицию, на количество не умножается.
        price_per_piece: i.pricePosition,
        line_total: i.pricePosition,
        client_item: true,
        payout_mode: freePayoutMode(i),
      })),
    ],
    // Складская сводка для списания заготовок на стороне партнёра.
    stock: {
      total_quantity: totalQuantity,
      breakdown: stockBreakdown,
    },
    payment: {
      // Полный чек заказа — для пункта самовывоза.
      order_total: total,
      prepaid,
      balance_due: balanceDue,
      // Остаток берётся при получении только на самовывозе.
      balance_on_pickup: isPickup,
    },
    // Заработок партнёра с этого заказа — чтобы его CRM считала доход с нас.
    // partner_earning — чистый заработок (доля от маржи); reward — сколько мы
    // ему платим всего (заработок + возврат себестоимости материалов).
    settlement: {
      partner_earning: settlement.partnerProfit,
      reward: settlement.reward,
      materials: settlement.materials,
      rate_percent: partnerRateBasisPoints / 100,
    },
    delivery: {
      method: order.deliveryMethod,
      is_pickup: isPickup,
    },
    files: {
      // Партнёр скачивает по этим ссылкам со своим X-Partner-Token.
      tech_spec_url: techSpecUrls[0] ?? null,
      tech_spec_urls: techSpecUrls,
      sticker_url: `${base}/partner/orders/${order.id}/sticker`,
    },
  };
}

export type PartnerOrderPayload = ReturnType<typeof buildPartnerOrderPayload>;
