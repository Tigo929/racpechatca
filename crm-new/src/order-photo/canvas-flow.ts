import { EnumStatus } from 'src/generated/prisma/enums';

/**
 * Путь холста — четыре этапа (решение владельца, 19.12.2026).
 *
 *   На согласовании → У подрядчика → Готов → Оплачен
 *
 * Раньше их было семь, и владелец прощёлкивал половину подряд за одну
 * минуту: «Обратился», «Новый» и «На согласовании» для него одно и то же —
 * собираем с клиента данные; «В работе» подрядчик никогда не сообщал.
 *
 * Сами статусы в базе остались прежними: по LEAD и NEW работают приветствие,
 * автоответ, отчёты и Метрика. Объединение — только то, что видит человек:
 * подпись, шаг в карточке и отбор в списке. Копия — в
 * frontend/src/utils/canvas-flow.ts.
 */
export const CANVAS_STAGE_STATUSES: Partial<Record<EnumStatus, EnumStatus[]>> =
  {
    [EnumStatus.NEW]: [
      EnumStatus.LEAD,
      EnumStatus.NEW,
      EnumStatus.APPROVAL_SENT,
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

/** Заказ ещё не у подрядчика: отправка задания переводит его дальше. */
export function beforeContractor(status: string): boolean {
  return (CANVAS_STAGE_STATUSES[EnumStatus.NEW] as string[]).includes(status);
}
