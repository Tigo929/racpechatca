import { EnumProductCategory, EnumStatus } from 'src/generated/prisma/enums';

/**
 * Папку заказа отправили на принтеры — заказ «В обработке» (29.12.2026,
 * просьба владельца). Сообщает утилита «Печать на 4 принтера».
 *
 * Двигаем только вперёд. Всё, что после печати («Готов», «Отправлен»…),
 * не трогаем: это перепечатка брака, и заказ не должен откатываться назад.
 * «Обратился» тоже: он не оплачен, а «В обработке» считается оплаченным.
 */
const BEFORE_PRINT: EnumStatus[] = [
  EnumStatus.NEW,
  EnumStatus.FOLDER_STRUCTURE_CREATED,
];

export function printStartsWork(order: {
  productCategory: string | null;
  status: string;
}): boolean {
  return (
    order.productCategory === EnumProductCategory.PHOTO &&
    BEFORE_PRINT.includes(order.status as EnumStatus)
  );
}

/** Номер заказа и ничего больше: «20261229-408». */
export function isOrderNumber(value: string): boolean {
  return /^\d{8}-\d{3,6}$/.test(value);
}
