import { EnumStatus } from 'src/generated/prisma/enums';

/**
 * Путь холста (решение владельца, 19.12.2026).
 *
 *   Обратился → Новый → На согласовании → У подрядчика → Готов → Оплачен
 *
 * «На согласовании» — клиенту отправили предпечатную версию и ждём ответа.
 * Ставит его человек: макет холста уходит из переписки, а не из CRM.
 * «В работе» слит с «У подрядчика»: о начале печати подрядчик не сообщал.
 *
 * Объединение — только то, что видит человек: подпись, шаг в карточке и
 * отбор в списке. Статусы в базе прежние. Копия — в
 * frontend/src/utils/canvas-flow.ts.
 */
export const CANVAS_STAGE_STATUSES: Partial<Record<EnumStatus, EnumStatus[]>> =
  {
    [EnumStatus.NEW]: [
      EnumStatus.NEW,
      EnumStatus.FOLDER_STRUCTURE_CREATED,
      EnumStatus.PRINTED,
    ],
    [EnumStatus.SENT]: [EnumStatus.SENT, EnumStatus.IN_PROGRESS],
    [EnumStatus.READY]: [
      EnumStatus.READY,
      EnumStatus.DONE,
      EnumStatus.READY_FOR_REVIEW,
      EnumStatus.SHIPMENT_CREATED,
    ],
  };

const BEFORE_CONTRACTOR: string[] = [
  EnumStatus.LEAD,
  EnumStatus.NEW,
  EnumStatus.APPROVAL_SENT,
  EnumStatus.FOLDER_STRUCTURE_CREATED,
  EnumStatus.PRINTED,
];

/** Заказ ещё не у подрядчика: отправка задания переводит его дальше. */
export function beforeContractor(status: string): boolean {
  return BEFORE_CONTRACTOR.includes(status);
}
