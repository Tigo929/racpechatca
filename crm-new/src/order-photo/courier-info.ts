/**
 * Что ещё спросить у клиента, который выбрал доставку холста до двери.
 *
 * Без адреса и телефона заявку на доставку подрядчику не отправить, а
 * раньше их спрашивали только в переписке, когда холст уже был готов
 * (просьба владельца 15.12.2026: запрашивать сразу). Спрашиваем ровно то,
 * чего нет: адрес с сайта приходит в примечании строкой «Адрес доставки: …»
 * (CanvasOrderForm в web-photo), телефон — строкой «Телефон: …».
 */
export function missingCourierInfo(order: {
  deliveryMethod?: string | null;
  note?: string | null;
  recipientPhone?: string | null;
}): string | null {
  if ((order.deliveryMethod ?? '').toUpperCase() !== 'PRODUCTION_MSK') {
    return null;
  }
  const note = order.note ?? '';
  const hasAddress = /Адрес доставки[ \t]*:[ \t]*\S/i.test(note);
  const hasPhone =
    Boolean(order.recipientPhone?.trim()) ||
    /^[ \t]*(?:Телефон|MAX)[ \t]*:[ \t]*\+?\d/im.test(note);
  if (hasAddress && hasPhone) return null;
  const address = 'адрес доставки (улица, дом, подъезд, этаж, квартира)';
  const phone = 'номер телефона для курьера';
  if (hasAddress) return phone;
  return hasPhone ? address : `${address} и ${phone}`;
}
