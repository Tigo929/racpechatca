/**
 * Текст задания фотопечатнику.
 *
 * Только то, что нужно для печати: номер заказа, что и сколько печатать,
 * на какой бумаге и как заказ уходит дальше. Ни имени, ни телефона, ни
 * адреса клиента — подрядчику они не нужны, и это чужие личные данные.
 *
 * Владелец видит текст в окне перед отправкой и может его поправить:
 * формулировки вроде «доставка» подрядчик понимает по-своему, и решать
 * их за владельца автомат не должен.
 */

export interface PrinterTaskOrder {
  numberOrder: string;
  isUrgent: boolean;
  deliveryMethod: string | null;
  items: { formatPaper: string; typePaper: string; quantity: number }[];
}

const PAPER_LABELS: Record<string, string> = {
  GLOSS: 'глянцевая',
  MATTE: 'матовая',
};

/** Как заказ уходит от нас: подрядчику важно одно — забираем или везём. */
const DELIVERY_LABELS: Record<string, string> = {
  PICKUP: 'самовывоз',
  YANDEX_PVZ: 'доставка (ПВЗ Яндекс)',
  OZON_PVZ: 'доставка (ПВЗ Ozon)',
  PRODUCTION_MSK: 'доставка по Москве',
  OZON_SELLER: 'доставка (Ozon)',
  WB_SELLER: 'доставка (WB)',
};

export function deliveryLabel(method: string | null): string {
  if (!method) return 'уточню';
  return DELIVERY_LABELS[method] ?? method;
}

export function buildPrinterTaskText(
  order: PrinterTaskOrder,
  fileCount = 0,
): string {
  const lines: string[] = [];
  if (order.isUrgent) lines.push('🔥 СРОЧНО');
  lines.push(`Заказ ${order.numberOrder}`);
  lines.push('');
  const total = order.items.reduce((s, i) => s + i.quantity, 0);
  for (const item of order.items) {
    const paper = PAPER_LABELS[item.typePaper] ?? item.typePaper;
    lines.push(`• ${item.formatPaper.trim()} — ${item.quantity} шт, ${paper}`);
  }
  if (order.items.length > 1) lines.push(`Всего: ${total} шт`);
  lines.push('');
  lines.push(`Получение: ${deliveryLabel(order.deliveryMethod)}`);
  if (fileCount > 0) lines.push(`Файлы для печати: ${fileCount} шт — ниже`);
  return lines.join('\n');
}
