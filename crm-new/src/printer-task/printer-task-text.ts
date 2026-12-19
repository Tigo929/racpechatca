/**
 * Текст задания подрядчику по холстам (@daoartshop).
 *
 * Здесь — производственная часть: номер заказа, какой холст и сколько,
 * материал, допы (лак, багет). Вторую часть — куда везти, кому и сколько
 * взять с клиента — окно собирает из полей (frontend/src/utils/
 * contractor-task.ts): с 19.12.2026 владелец заполняет их, а не дописывает
 * руками в текст.
 *
 * Весь текст владелец видит в окне перед отправкой.
 */

export interface PrinterTaskCanvasItem {
  formatCanvas: string;
  material: string | null;
  quantity: number;
  varnish: boolean;
  frame: boolean;
}

export interface PrinterTaskOrder {
  numberOrder: string;
  isUrgent: boolean;
  canvasItems: PrinterTaskCanvasItem[];
}

const MATERIAL_LABELS: Record<string, string> = {
  SYNTHETIC: 'синтетика',
  COTTON: 'хлопок',
};

/** «Холст 50 × 70 см, синтетика — 1 шт, лак, багет». */
function canvasLine(item: PrinterTaskCanvasItem): string {
  const format = item.formatCanvas.trim();
  const name = /холст/i.test(format) ? format : `Холст ${format}`;
  const extras: string[] = [];
  const material = item.material ? MATERIAL_LABELS[item.material] : undefined;
  // В новых позициях материал уже в названии размера — не повторяем.
  if (material && !format.toLowerCase().includes(material)) {
    extras.push(material);
  }
  if (item.varnish) extras.push('лак');
  if (item.frame) extras.push('багет');
  const tail = extras.length > 0 ? `, ${extras.join(', ')}` : '';
  return `• ${name} — ${item.quantity} шт${tail}`;
}

export function buildPrinterTaskText(order: PrinterTaskOrder): string {
  const lines: string[] = [];
  if (order.isUrgent) lines.push('🔥 СРОЧНО');
  lines.push(`Заказ ${order.numberOrder}`);
  lines.push('');
  for (const item of order.canvasItems) lines.push(canvasLine(item));
  if (order.canvasItems.length > 1) {
    const total = order.canvasItems.reduce((s, i) => s + i.quantity, 0);
    lines.push(`Всего: ${total} шт`);
  }
  return lines.join('\n');
}
