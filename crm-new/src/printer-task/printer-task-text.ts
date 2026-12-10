/**
 * Текст задания подрядчику по холстам (@daoartshop).
 *
 * Только то, что нужно для производства: номер заказа, какой холст и
 * сколько, материал, допы (лак, багет) и как заказ уходит дальше. Ни имени,
 * ни телефона, ни адреса клиента — это чужие личные данные; если везёт
 * производство, адрес владелец впишет в окне сам.
 *
 * Владелец видит текст в окне перед отправкой и может его поправить.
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
  deliveryMethod: string | null;
  canvasItems: PrinterTaskCanvasItem[];
}

const MATERIAL_LABELS: Record<string, string> = {
  SYNTHETIC: 'синтетика',
  COTTON: 'хлопок',
};

/** Как заказ уходит от производства: забираем сами или везут они. */
const DELIVERY_LABELS: Record<string, string> = {
  PICKUP: 'самовывоз',
  PRODUCTION_MSK: 'доставка по Москве (в пределах МКАД)',
  YANDEX_PVZ: 'доставка (ПВЗ Яндекс)',
  OZON_PVZ: 'доставка (ПВЗ Ozon)',
  OZON_SELLER: 'доставка (Ozon)',
  WB_SELLER: 'доставка (WB)',
};

export function deliveryLabel(method: string | null): string {
  if (!method) return 'уточню';
  return DELIVERY_LABELS[method] ?? method;
}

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

export function buildPrinterTaskText(
  order: PrinterTaskOrder,
  fileCount = 0,
): string {
  const lines: string[] = [];
  if (order.isUrgent) lines.push('🔥 СРОЧНО');
  lines.push(`Заказ ${order.numberOrder}`);
  lines.push('');
  for (const item of order.canvasItems) lines.push(canvasLine(item));
  if (order.canvasItems.length > 1) {
    const total = order.canvasItems.reduce((s, i) => s + i.quantity, 0);
    lines.push(`Всего: ${total} шт`);
  }
  lines.push('');
  lines.push(`Получение: ${deliveryLabel(order.deliveryMethod)}`);
  if (fileCount > 0) lines.push(`Файлы для печати: ${fileCount} шт — ниже`);
  return lines.join('\n');
}
