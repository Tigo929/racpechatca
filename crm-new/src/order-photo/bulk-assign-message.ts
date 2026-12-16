import { escapeHtml } from 'src/tasks/task-reminder-rules';

/** Запас до предела Telegram в 4096 знаков на одно сообщение. */
const MESSAGE_LIMIT = 3500;
const NOTE_LIMIT = 300;

export interface BulkAssignedOrder {
  numberOrder: string;
  deadline: Date | null;
  isUrgent: boolean;
  note: string | null;
  /** Состав, уже подготовленный для HTML. */
  lines: string[];
}

/**
 * Одно сообщение на все назначенные заказы: номер, срок, состав и начало
 * примечания. Не помещается — делим между заказами, а не посреди заказа.
 */
export function buildBulkAssignmentMessages(
  orders: BulkAssignedOrder[],
  username: string,
): string[] {
  const nick = username.trim().replace(/^@/, '');
  const head = `🔔 ${nick ? `@${nick}, вам` : 'Вам'} назначены задачи: ${orders.length}`;
  const blocks = orders.map((o) => {
    const deadline = o.deadline
      ? `до ${o.deadline.toLocaleDateString('ru-RU', {
          timeZone: 'Europe/Moscow',
          day: 'numeric',
          month: 'long',
        })}`
      : 'срок не указан';
    const note = (o.note ?? '').trim();
    const short =
      note.length > NOTE_LIMIT ? `${note.slice(0, NOTE_LIMIT)}…` : note;
    return [
      `📋 <code>${escapeHtml(o.numberOrder)}</code> — ${deadline}${o.isUrgent ? ' 🔥 СРОЧНО' : ''}`,
      ...o.lines,
      ...(short ? [`📝 <i>${escapeHtml(short)}</i>`] : []),
    ].join('\n');
  });

  const messages: string[] = [];
  let current = head;
  for (const block of blocks) {
    if (current !== head && current.length + block.length + 2 > MESSAGE_LIMIT) {
      messages.push(current);
      current = block;
    } else {
      current += `\n\n${block}`;
    }
  }
  messages.push(current);
  return messages;
}
