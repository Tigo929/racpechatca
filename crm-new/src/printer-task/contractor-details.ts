import { noteField, normalizePhone } from 'src/order-photo/client-contact';
import { computePrepayment } from 'src/order-photo/prepayment';

/**
 * Что передать подрядчику вместе с холстом: кому, куда, когда и сколько
 * взять с клиента (19.12.2026). Раньше владелец дописывал это в текст
 * задания руками в каждом заказе.
 *
 * Подставляем то, что уже известно: сначала сохранённое в заказе, затем
 * строки заявки с сайта («Имя», «Телефон», «Адрес доставки»), для телефона —
 * ещё номер из ссылки на чат MAX. Пусто — человек впишет сам.
 */
export interface ContractorDetails {
  name: string;
  phone: string;
  address: string;
  wish: string;
  /** Сколько подрядчик берёт с клиента при получении. */
  collect: number;
}

export interface ContractorSourceOrder {
  status: string;
  totalOrder: number;
  prepaidAmount: number | null;
  prepayAsked: number | null;
  recipientName: string | null;
  recipientPhone: string | null;
  recipientAddress: string | null;
  deliveryWish: string | null;
  contractorCollect: number | null;
  note: string | null;
  urlCommunication: string | null;
}

function phoneFromChat(url: string | null): string | null {
  return normalizePhone(/max\.ru\/\+?(\d{11})(?:\D|$)/i.exec(url ?? '')?.[1]);
}

/**
 * Остаток по заказу на сейчас: сумма заказа минус предоплата.
 *
 * Предоплату не записали — считаем названную клиенту в счёте, как в
 * сообщениях ему: окно показывает это рядом с суммой.
 */
export function restFromClient(
  order: Pick<
    ContractorSourceOrder,
    'status' | 'totalOrder' | 'prepaidAmount' | 'prepayAsked'
  >,
): number {
  if (order.status === 'PAID' || order.status === 'COMPLETED') return 0;
  const { balanceDue } = computePrepayment(
    order.totalOrder,
    order.prepaidAmount,
    order.prepayAsked,
  );
  return Math.max(0, balanceDue);
}

export function contractorDetails(
  order: ContractorSourceOrder,
): ContractorDetails {
  const note = order.note ?? '';
  return {
    name: order.recipientName?.trim() || noteField(note, 'Имя') || '',
    phone:
      normalizePhone(order.recipientPhone) ??
      normalizePhone(noteField(note, 'Телефон')) ??
      phoneFromChat(order.urlCommunication) ??
      '',
    address:
      order.recipientAddress?.trim() || noteField(note, 'Адрес доставки') || '',
    wish: order.deliveryWish?.trim() || '',
    collect: order.contractorCollect ?? restFromClient(order),
  };
}

/** Что сохранить в заказе. Непонятный телефон остаётся только в тексте. */
export function contractorPatch(input: Partial<ContractorDetails>) {
  const text = (value: string | undefined, max: number) =>
    value === undefined ? undefined : value.trim().slice(0, max) || null;
  const phone = normalizePhone(input.phone);
  return {
    recipientName: text(input.name, 200),
    ...(phone ? { recipientPhone: phone } : {}),
    recipientAddress: text(input.address, 500),
    deliveryWish: text(input.wish, 200),
    contractorCollect:
      input.collect === undefined
        ? undefined
        : Math.max(0, Math.round(input.collect)),
  };
}
