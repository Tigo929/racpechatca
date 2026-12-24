import { computePrepayment } from 'src/order-photo/prepayment';

/**
 * Заказ холста в беседе с подрядчиком: что написано и какие кнопки
 * (24.12.2026, просьба владельца). Здесь только правила — без сети и базы.
 *
 * Зачем: подрядчик отчитывался словами («доставили, 1425 оплатили нам»), и в
 * общем расчёте за неделю забывал взятые с клиента деньги — 24.12 так
 * потерялись 3 470 ₽ по заказу 20261215-131. Теперь он отмечает кнопкой, а
 * сумма ложится в заказ.
 */

export const DEAL_CB = 'holst:';
export const CHAT_CB = 'holstchat:';
export const BILL_CB = 'holstbill:';

export type PaidTo = 'CONTRACTOR' | 'OWNER' | 'NONE';

export interface DealOrder {
  id: string;
  numberOrder: string;
  status: string;
  deliveryMethod: string;
  totalOrder: number;
  prepaidAmount: number | null;
  prepayAsked: number | null;
  contractorCollect: number | null;
}

export interface DealState {
  test: boolean;
  text: string;
  readyAt: Date | null;
  readyBy: string | null;
  deliveredAt: Date | null;
  deliveredBy: string | null;
  paidTo: string | null;
  paidAmount: number | null;
  paidBy: string | null;
  photoCount?: number;
}

export interface Button {
  text: string;
  callback_data: string;
}
export interface Keyboard {
  inline_keyboard: Button[][];
}

const READY_OR_LATER = [
  'READY',
  'DONE',
  'READY_FOR_REVIEW',
  'SHIPMENT_CREATED',
  'PAID',
  'COMPLETED',
];

export function isClosed(status: string): boolean {
  return status === 'PAID' || status === 'COMPLETED';
}

/** Холст клиенту отдаёт подрядчик: везёт до двери или выдаёт у себя. */
export function contractorHandsOver(order: {
  deliveryMethod: string;
}): boolean {
  return (
    order.deliveryMethod === 'PRODUCTION_MSK' ||
    order.deliveryMethod === 'PICKUP'
  );
}

export function rub(value: number): string {
  return `${Math.round(value).toLocaleString('ru-RU')} ₽`;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** «24.12 в 16:05» по Москве. */
export function when(date: Date): string {
  const msk = new Date(date.getTime() + 3 * 60 * 60 * 1000).toISOString();
  return `${msk.slice(8, 10)}.${msk.slice(5, 7)} в ${msk.slice(11, 16)}`;
}

/**
 * Строку об оплате бот пишет сам по живому заказу: клиент мог заплатить нам
 * уже после отправки задания. Из текста окна её убираем, чтобы в сообщении
 * не стояло двух разных сумм. Формулировки — из frontend contractor-task.ts.
 */
export function withoutPaymentLine(text: string): string {
  return text
    .split('\n')
    .filter(
      (line) =>
        !/^(Остаток оплаты:|Оплата: клиент всё оплатил)/i.test(line.trim()),
    )
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Сколько подрядчик должен взять с клиента сейчас. Записанная предоплата
 * важнее суммы из задания: клиент внёс остаток нам — брать нечего.
 */
export function dueFromClient(order: DealOrder): number {
  if (!contractorHandsOver(order)) return 0;
  const asked = Math.max(0, order.contractorCollect ?? 0);
  const { recorded, balanceDue } = computePrepayment(
    order.totalOrder,
    order.prepaidAmount,
    order.prepayAsked,
  );
  return recorded ? Math.min(asked, Math.max(0, balanceDue)) : asked;
}

/** Клиент рассчитался с нами полностью ещё до получения. */
export function paidInAdvance(order: DealOrder): boolean {
  return (
    order.prepaidAmount !== null && order.prepaidAmount >= order.totalOrder
  );
}

/** «1425», «1 425 ₽», «взяли 1425 р» → 1425. Не число — null. */
export function parseAmount(text: string): number | null {
  const found = text
    .replace(/[\u00a0\u202f]/g, ' ')
    .match(/\d{1,3}(?:[ .]\d{3})+(?!\d)|\d+/g);
  // Два числа — непонятно, какое из них сумма: лучше переспросить.
  if (!found || found.length !== 1) return null;
  const value = Number(found[0].replace(/[ .]/g, ''));
  return Number.isSafeInteger(value) && value <= 1_000_000 ? value : null;
}

export function handedWord(order: DealOrder): string {
  return order.deliveryMethod === 'PICKUP' ? 'Заказ забрали' : 'Доставлен';
}

function moneyLine(order: DealOrder, deal: DealState): string | null {
  if (!contractorHandsOver(order) || deal.paidTo) return null;
  const due = dueFromClient(order);
  return due > 0
    ? `💰 <b>Взять с клиента: ${rub(due)}</b> — на свой счёт`
    : '💰 <b>С клиента ничего не брать</b> — всё оплачено';
}

function paidLine(deal: DealState): string | null {
  const by = deal.paidBy ? ` (${escapeHtml(deal.paidBy)})` : '';
  if (deal.paidTo === 'CONTRACTOR')
    return `💵 Оплату взяли вы: <b>${rub(deal.paidAmount ?? 0)}</b>${by}`;
  if (deal.paidTo === 'OWNER')
    return `📲 Клиент перевёл Распечатке: <b>${rub(deal.paidAmount ?? 0)}</b>${by}`;
  if (deal.paidTo === 'NONE') return `🚫 Клиент не оплатил${by}`;
  return null;
}

/** Текст сообщения в беседе. HTML. */
export function dealText(order: DealOrder, deal: DealState): string {
  const by = (name: string | null) => (name ? ` (${escapeHtml(name)})` : '');
  const steps: string[] = [];
  if (deal.readyAt)
    steps.push(`✅ Готов ${when(deal.readyAt)}${by(deal.readyBy)}`);
  else if (!deal.test && READY_OR_LATER.includes(order.status))
    steps.push('✅ Готов');
  if (deal.deliveredAt)
    steps.push(
      `🚚 ${handedWord(order)} ${when(deal.deliveredAt)}${by(deal.deliveredBy)}`,
    );
  const paid = paidLine(deal);
  if (paid) steps.push(paid);
  if (deal.photoCount) steps.push(`📸 Фото готовой работы: ${deal.photoCount}`);

  const parts = [
    ...(deal.test ? ['🧪 <i>Проверка — делать ничего не нужно</i>'] : []),
    ...(order.status === 'CANCELLED'
      ? ['🚫 <b>ЗАКАЗ ОТМЕНЁН — делать и везти не нужно</b>']
      : []),
    escapeHtml(deal.text),
  ];
  const money = order.status === 'CANCELLED' ? null : moneyLine(order, deal);
  if (money) parts.push(money);
  if (steps.length > 0) parts.push(steps.join('\n'));
  // Проверка статусов не меняет — говорим, что было бы на самом деле.
  if (deal.test && (deal.readyAt || deal.deliveredAt))
    parts.push(
      `🗂 <i>В CRM заказ стал бы «${settle(order, deal).close ? 'Оплачен' : 'Готов'}»</i>`,
    );
  return parts.join('\n\n');
}

const button = (text: string, orderId: string, action: string): Button[] => [
  { text, callback_data: `${DEAL_CB}${orderId}:${action}` },
];

/** Кнопки «кто получил деньги». back — меню открыли, чтобы исправить. */
export function payKeyboard(order: DealOrder, back: boolean): Keyboard {
  const due = dueFromClient(order);
  if (due === 0) {
    // Брать было нечего. Исправить можно одно: деньги всё-таки взяли.
    return {
      inline_keyboard: [
        button('✏️ Взяли мы — вписать сумму', order.id, 'other'),
        button('« Назад', order.id, 'back'),
      ],
    };
  }
  return {
    inline_keyboard: [
      // Сумма — в самой кнопке: её поменяли в CRM, пока сообщение не
      // обновилось, — нажатие по старой не запишет чужое число.
      button(`💵 Взяли мы: ${rub(due)}`, order.id, `took-${due}`),
      button('✏️ Взяли мы, другая сумма', order.id, 'other'),
      button('📲 Клиент перевёл Распечатке', order.id, 'owner'),
      button('🚫 Не оплатил', order.id, 'none'),
      back
        ? button('« Назад', order.id, 'back')
        : button('↩️ Ещё не доставлен', order.id, 'undeliver'),
    ],
  };
}

/** Кнопки под заказом — по тому, что уже отмечено. */
export function dealKeyboard(order: DealOrder, deal: DealState): Keyboard {
  if (order.status === 'CANCELLED') return { inline_keyboard: [] };
  const handsOver = contractorHandsOver(order);

  if (deal.deliveredAt) {
    if (!deal.paidTo && dueFromClient(order) > 0)
      return payKeyboard(order, false);
    return {
      inline_keyboard: [button('✏️ Исправить оплату', order.id, 'fix')],
    };
  }
  const rows: Button[][] = [];
  const ready =
    Boolean(deal.readyAt) ||
    (!deal.test && READY_OR_LATER.includes(order.status));
  if (!ready) rows.push(button('✅ Заказ готов', order.id, 'ready'));
  if (handsOver)
    rows.push(
      button(
        order.deliveryMethod === 'PICKUP'
          ? '🤝 Заказ забрали'
          : '🚚 Заказ доставлен',
        order.id,
        'delivered',
      ),
    );
  if (deal.readyAt && (deal.test || order.status === 'READY'))
    rows.push(button('↩️ Ещё не готов', order.id, 'unready'));
  return { inline_keyboard: rows };
}

export interface Settlement {
  /** Деньги сошлись — заказ можно закрывать. */
  close: boolean;
  /** Что проверить владельцу. null — проверять нечего. */
  alert: string | null;
}

/**
 * Холст у клиента. Закрываем сами, только когда деньги сошлись. Перевод на
 * счёт владельца подрядчик видеть не может — его подтверждает владелец.
 */
export function settle(order: DealOrder, deal: DealState): Settlement {
  if (!deal.deliveredAt) return { close: false, alert: null };
  const due = dueFromClient(order);
  const amount = deal.paidAmount ?? 0;
  if (deal.paidTo === 'CONTRACTOR') {
    if (amount < due)
      return {
        close: false,
        alert: `Подрядчик взял ${rub(amount)}, а нужно было ${rub(due)}. Не хватает ${rub(due - amount)}.`,
      };
    return {
      close: true,
      alert:
        amount > due
          ? `Подрядчик взял ${rub(amount)}, а нужно было ${rub(due)} — больше на ${rub(amount - due)}.`
          : null,
    };
  }
  if (deal.paidTo === 'OWNER')
    return {
      close: false,
      alert: `Подрядчик отметил: клиент перевёл вам ${rub(amount)}. Проверьте, что деньги пришли.`,
    };
  if (deal.paidTo === 'NONE')
    return {
      close: false,
      alert:
        due > 0
          ? `Клиент не оплатил ${rub(due)}.`
          : 'Подрядчик отметил, что оплаты не было.',
    };
  if (due > 0) return { close: false, alert: null }; // ждём ответа про деньги
  if (paidInAdvance(order)) return { close: true, alert: null };
  return {
    close: false,
    alert: `Брать с клиента подрядчику не велели, а полная оплата в заказе не записана: внесено ${rub(order.prepaidAmount ?? 0)} из ${rub(order.totalOrder)}. Проверьте, что остаток у вас.`,
  };
}

/**
 * Доставка подрядчика (его тариф, 18.12.2026): 700 ₽ внутри МКАД, за МКАД
 * +35 ₽ за км, холст больше 90×150 — 950 ₽. Клиенту мы считаем 50 ₽ за км,
 * поэтому сумма здесь своя. Не совпало — в карточке заказа можно вписать.
 */
export const CONTRACTOR_KM_PRICE = 35;
export const CONTRACTOR_BIG_DELIVERY = 950;

export interface BillOrder extends DealOrder {
  deliveryMkadKm: number | null;
  canvasItems: {
    formatCanvas: string;
    sizeKey: string | null;
    contractorCostPosition: number;
  }[];
}

function isBigCanvas(item: { formatCanvas: string; sizeKey: string | null }) {
  const size = /(\d+(?:[.,]\d+)?)\s*[xх×*]\s*(\d+(?:[.,]\d+)?)/i.exec(
    item.sizeKey ?? item.formatCanvas,
  );
  if (!size) return false;
  const sides = [size[1], size[2]].map((v) => Number(v.replace(',', '.')));
  return Math.min(...sides) > 90 || Math.max(...sides) > 150;
}

export function contractorDelivery(
  order: BillOrder,
  basePrice: number,
  override: number | null,
): number {
  if (order.deliveryMethod !== 'PRODUCTION_MSK') return 0;
  if (override !== null) return override;
  const base = order.canvasItems.some(isBigCanvas)
    ? CONTRACTOR_BIG_DELIVERY
    : basePrice;
  return base + Math.max(0, order.deliveryMkadKm ?? 0) * CONTRACTOR_KM_PRICE;
}

export interface BillRow {
  number: string;
  /** Холсты и допы, цена подрядчика. */
  cost: number;
  delivery: number;
  /** Сколько подрядчик уже взял с клиента. */
  taken: number;
  /** Сколько заплатить. Меньше нуля — должен он. */
  owed: number;
}

export function billRow(
  order: BillOrder,
  deal: {
    paidTo: string | null;
    paidAmount: number | null;
    deliveryCost: number | null;
  },
  basePrice: number,
): BillRow {
  const cost = order.canvasItems.reduce(
    (sum, item) => sum + item.contractorCostPosition,
    0,
  );
  const delivery = contractorDelivery(order, basePrice, deal.deliveryCost);
  const taken = deal.paidTo === 'CONTRACTOR' ? (deal.paidAmount ?? 0) : 0;
  return {
    number: order.numberOrder,
    cost,
    delivery,
    taken,
    owed: cost + delivery - taken,
  };
}

/** Заказ сдан — пора в расчёт. null — ждём, кто получил деньги. */
export function readyForBill(
  order: DealOrder,
  deal: Pick<DealState, 'readyAt' | 'deliveredAt' | 'paidTo'>,
): boolean | null {
  if (order.status === 'CANCELLED') return false;
  if (!contractorHandsOver(order)) return Boolean(deal.readyAt);
  if (!deal.deliveredAt) return false;
  return deal.paidTo || dueFromClient(order) === 0 ? true : null;
}

/** «20261220-201» → «1220-201»: так номера пишет сам подрядчик. */
export function shortNumber(numberOrder: string): string {
  return numberOrder.replace(/^\d{4}(?=\d{4}-)/, '');
}

const plain = (value: number) => Math.round(value).toLocaleString('ru-RU');

function billLine(row: BillRow): string {
  const parts = [
    plain(row.cost),
    ...(row.delivery > 0 ? [`доставка ${plain(row.delivery)}`] : []),
  ].join(' + ');
  const taken = row.taken > 0 ? ` − взяли с клиента ${plain(row.taken)}` : '';
  return `• <b>${shortNumber(row.number)}</b>: ${parts}${taken} = <b>${rub(row.owed)}</b>`;
}

export function billTotal(rows: BillRow[]): number {
  return rows.reduce((sum, row) => sum + row.owed, 0);
}

/** Сколько строк влезает: предел сообщения Telegram — 4096 знаков. */
const BILL_MAX_ROWS = 35;

export function billText(
  rows: BillRow[],
  waiting: string[],
  test: boolean,
  paid?: { at: Date; by: string },
): string {
  const total = billTotal(rows);
  const shown = rows.slice(-BILL_MAX_ROWS);
  const hidden = rows.length - shown.length;
  const outcome = paid
    ? `✅ <b>Оплачено ${rub(Math.max(0, total))}</b> — ${when(paid.at)} (${escapeHtml(paid.by)})`
    : total >= 0
      ? `<b>Итого к оплате: ${rub(total)}</b>`
      : `<b>Итого: подрядчик должен Распечатке ${rub(-total)}</b>`;
  return [
    ...(test ? ['🧪 <i>Проверка</i>'] : []),
    '💰 <b>Расчёт за сданные холсты</b>',
    rows.length > 0
      ? [
          ...(hidden > 0 ? [`…и ещё ${hidden} выше, они в итоге учтены`] : []),
          ...shown.map(billLine),
        ].join('\n')
      : 'Новых сданных заказов пока нет.',
    ...(rows.length > 0 ? [outcome] : []),
    ...(waiting.length > 0 && !paid
      ? [
          `⏳ Не отмечено, кто получил деньги: ${waiting.map(shortNumber).join(', ')}`,
        ]
      : []),
  ].join('\n\n');
}
