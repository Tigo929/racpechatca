import type { DtoCreateLead } from 'src/order-photo/dto/create-lead.dto';

/**
 * Заказы с кнопки «Купить» в Яндексе: расчёты без базы.
 *
 * Протокол Яндекса — https://yandex.ru/support/merchants-ru-ycp/ru/. Товары и
 * цены знает сайт, а оформление, пункты Ozon и ход доставки — CRM.
 */

const MOSCOW_TZ = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Часовые пояса регионов; остальная Россия живёт по московскому времени. */
const ZONES: [RegExp, number][] = [
  [/калининград/, 2],
  [/самар|тольятти|удмурт|ижевск|саратов|ульяновск|астрахан/, 4],
  [
    /свердловск|екатеринбург|челябинск|перм|башкорт|уфа|оренбург|курган|тюмен|ханты|ямал/,
    5,
  ],
  [/омск/, 6],
  [/новосибирск|томск|алтай|кемеров|кузбасс|красноярск|хакас|тыва/, 7],
  [/иркутск|бурят/, 8],
  [/амурск|забайкал|якут|саха(?!лин)/, 9],
  [/приморск|хабаровск|еврейск/, 10],
  [/сахалин|магадан/, 11],
  [/камчат|чукот/, 12],
];

/** Регион в адресе Ozon стоит первым, иногда перед ним индекс. */
function region(address: string): string {
  const parts = address
    .toLowerCase()
    .split(',')
    .map((part) => part.trim());
  return parts.find((part) => part && !/^\d+$/.test(part)) ?? '';
}

/** Смещение от UTC в часах — по адресу пункта. */
export function pointTimeZone(address: string): number {
  const where = region(address);
  const hit = ZONES.find(([names]) =>
    // С начала слова: внутри «Томская» тоже есть «омск».
    new RegExp(`(?<![а-яё])(?:${names.source})`).test(where),
  );
  return hit?.[1] ?? MOSCOW_TZ;
}

/**
 * Через сколько дней заказ будет в пункте: печать 1–3 дня и дорога.
 * От сдачи в Ozon до получения по нашим 150 посылкам (с ноября 2026) в среднем:
 * Москва 4 дня, Петербург 5, Урал и Сибирь 5–7, Приморье 12.
 */
export function deliveryDays(address: string): [number, number] {
  const where = region(address);
  const zone = pointTimeZone(address);
  if (/^(г\. |обл\. )?моск/.test(where)) return [3, 7];
  if (zone <= 4) return [4, 11];
  if (zone <= 7) return [6, 14];
  return [10, 21];
}

/** Дата по Москве: 2027-01-05. */
function moscowDay(at: Date): string {
  return new Date(at.getTime() + MOSCOW_TZ * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
}

/** Вариант доставки в пункт Ozon — он один: цена одна на всю страну. */
export function deliveryOption(
  point: { id: number; address: string },
  price: number,
  now: Date,
) {
  const [from, to] = deliveryDays(point.address);
  const day = (days: number) => ({
    date: moscowDay(new Date(now.getTime() + days * DAY_MS)),
  });
  return {
    id: `ozon-${point.id}`,
    cost: price,
    delivery_date_interval: {
      start_interval: day(from),
      end_interval: day(to),
      time_zone: MOSCOW_TZ,
    },
  };
}

const WEEK = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

/** «ежедневно 10:00–13:00, 14:00–18:00» → с 10 до 18 каждый день. */
export function workingHours(
  schedule: string | null,
): Record<(typeof WEEK)[number], string> | null {
  const times = schedule?.match(/\d{2}:\d{2}/g);
  const from = times?.[0];
  const last = times?.at(-1);
  if (!from || !last || times.length < 2) return null;
  // Круглосуточный пункт Яндекс ждёт как 00:00–23:59.
  const to = last === '24:00' || last === '00:00' ? '23:59' : last;
  const hours = `${from}-${to}`;
  return Object.fromEntries(WEEK.map((day) => [day, hours])) as Record<
    (typeof WEEK)[number],
    string
  >;
}

export interface PointRow {
  id: number;
  number: string | null;
  address: string;
  lat: number;
  lng: number;
  schedule: string | null;
}

/** Пункт Ozon в том виде, в каком его ждёт Яндекс. Без часов работы — нельзя. */
export function pickupPoint(row: PointRow) {
  const hours = workingHours(row.schedule);
  if (!hours) return null;
  return {
    id: String(row.id),
    name: row.number ? `Пункт Ozon ${row.number}` : 'Пункт Ozon',
    address: row.address,
    has_fitting: false,
    // Посылка уже оплачена: наложенного платежа у нашей доставки нет.
    is_cash_available: false,
    is_card_available: false,
    working_hours: hours,
    coordinates: { lat: row.lat, lon: row.lng },
    time_zone: pointTimeZone(row.address),
    // Справочник хранит часы одного дня: в выходные они бывают другими.
    ...(row.schedule?.startsWith('сегодня')
      ? { description: 'В отдельные дни пункт может работать по другим часам.' }
      : {}),
    display_service_type: 'ozon',
  };
}

export interface PlacedOrder {
  orderNumber: number;
  paymentMethod: 'online' | 'on_delivery';
  onlinePaymentMethod?: string;
}

const ONLINE: Record<string, string> = {
  card: 'картой',
  sbp: 'через СБП',
  split: 'частями',
  split_sbp: 'частями через СБП',
};

/** Заявка для CRM: сверху — откуда заказ и оплачен ли он. */
export function placedLead(
  sessionId: string,
  lead: DtoCreateLead,
  placed: PlacedOrder,
): DtoCreateLead {
  const how = ONLINE[placed.onlinePaymentMethod ?? ''];
  const payment =
    placed.paymentMethod === 'online'
      ? `оплачен онлайн${how ? ` ${how}` : ''}`
      : 'оплата при получении';
  return {
    ...lead,
    leadId: `yandex-${sessionId}`,
    comment: [
      `Заказ № ${placed.orderNumber} с кнопки «Купить» в Яндексе, ${payment}.`,
      lead.comment?.trim(),
    ]
      .filter(Boolean)
      .join('\n')
      .slice(0, 2000),
  };
}

export interface OrderProgress {
  createdAt: Date;
  /** Первый шаг вперёд от «Обратился». */
  startedAt: Date | null;
  cancelledAt: Date | null;
  shipment: {
    shippedAt: Date | null;
    arrivedAt: Date | null;
    deliveredAt: Date | null;
  } | null;
}

/** Ход доставки по порядку; «new» Яндекс требует всегда. */
export function deliveryStatuses(order: OrderProgress) {
  const steps: [string, Date | null | undefined][] = [
    ['new', order.createdAt],
    ['processing', order.startedAt],
    ['in_progress', order.shipment?.shippedAt],
    ['arrived_to_pickup_point', order.shipment?.arrivedAt],
    ['delivered', order.shipment?.deliveredAt],
    ['cancelled', order.cancelledAt],
  ];
  return steps.flatMap(([status, at]) =>
    at ? [{ status, timestamp: Math.floor(at.getTime() / 1000) }] : [],
  );
}
