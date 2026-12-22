import type { Prisma } from 'src/generated/prisma/client';
import { EnumStatus } from 'src/generated/prisma/enums';

/**
 * Поиск заказа по последним трём цифрам номера (22.12.2026, владелец).
 *
 * Заказ называют хвостом: «222» — это 20261221-222. Раньше три цифры
 * искались в любом месте номера, и «222» находило все заказы за 22.12.2026
 * (20261222-250, -252, -256…), а нужный стоял последним в списке.
 *
 * Правило одно на фото, футболки и холсты:
 * — сошёлся хвост номера — показываем только такие заказы;
 * — не сошёлся ни у кого — ищем как обычно (контакт, заметка), но дата
 *   внутри номера совпадением не считается;
 * — в любом поиске заказы в работе сверху, закрытые под ними, внутри
 *   каждой части — сначала новые.
 */

/** Три последние цифры номера, если ввели именно их: «222» или «-222». */
export function orderNumberTail(
  search: string | null | undefined,
): string | undefined {
  return /^-?(\d{3})$/.exec(search?.trim() ?? '')?.[1];
}

/**
 * Условие «номер заканчивается на эти цифры».
 *
 * У заказа с площадки в списке стоит её номер, поэтому хвост сверяем и с
 * ним: человек вводит те цифры, которые видит в строке.
 */
export function numberTailWhere(tail: string): Prisma.OrderPhotoWhereInput[] {
  return [
    { numberOrder: { endsWith: `-${tail}` } },
    { marketplaceOrderNumber: { endsWith: tail } },
  ];
}

/** Обычный поиск: номер, номер площадки, контакт, заметка. */
export function broadSearchWhere(term: string): Prisma.OrderPhotoWhereInput[] {
  const contains = { contains: term, mode: 'insensitive' as const };
  return [
    // Три цифры внутри номера — почти всегда кусок даты, а не заказ.
    ...(orderNumberTail(term) ? [] : [{ numberOrder: contains }]),
    // Заказ с площадки ищут её номером: именно он открыт в кабинете,
    // когда заказ понадобился.
    { marketplaceOrderNumber: contains },
    { urlCommunication: contains },
    { note: contains },
    // Номер отправления Ozon — им подписан стикер на посылке.
    { marketplacePostingNumber: contains },
  ];
}

const FINISHED_STATUSES: EnumStatus[] = [
  EnumStatus.PAID,
  EnumStatus.COMPLETED,
  EnumStatus.CANCELLED,
];

/**
 * Порядок найденного: сначала заказы в работе, потом закрытые.
 *
 * Смотрим на статус, а не на closedAt: у заказов, закрытых выплатой
 * исполнителю, эта дата пустая, и оплаченные стояли выше рабочих.
 */
export function compareFound(
  a: { status: EnumStatus; createdAt: Date },
  b: { status: EnumStatus; createdAt: Date },
): number {
  const finished = (status: EnumStatus) =>
    FINISHED_STATUSES.includes(status) ? 1 : 0;
  return (
    finished(a.status) - finished(b.status) ||
    b.createdAt.getTime() - a.createdAt.getTime()
  );
}
