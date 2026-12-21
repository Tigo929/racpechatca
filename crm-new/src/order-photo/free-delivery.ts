/**
 * Бесплатная доставка от порога.
 *
 * Правило простое, а последствие ошибки — нет: сайт показывает клиенту
 * итоговую сумму до отправки заявки, и если CRM посчитает доставку иначе,
 * человек увидит в подтверждении не то число, которое ему называли. Такое
 * запоминается надолго и разбирается вручную.
 *
 * ВАЖНО: порог обязан совпадать с тем, что показывает сайт
 * (`site.delivery.freeFrom` в web-photo). Числа лежат в двух местах, потому
 * что сайт не спрашивает CRM о доставке при отрисовке карточки товара.
 * Меняются они только вместе.
 */

/**
 * Доставка холста до двери по Москве в заявке с сайта, ₽.
 *
 * ВАЖНО: совпадает с `CANVAS_DELIVERY.courierMskPrice` в web-photo — сайт
 * показывает клиенту итог с этой суммой. Берётся не из настройки
 * `canvasDeliveryPrice`: там цена для заказов, которые менеджер заводит
 * сам, и если она разойдётся с сайтом, клиент получит не ту сумму,
 * которую ему называли.
 */
export const CANVAS_COURIER_MSK_PRICE = 700;

/**
 * Каждый километр за МКАД, ₽ (решение владельца 21.12.2026). Совпадает
 * с `CANVAS_DELIVERY.perKmPrice` в web-photo.
 */
export const CANVAS_COURIER_KM_PRICE = 50;

/** Доставка холста до двери. Километры неизвестны — цена как внутри МКАД. */
export function canvasCourierPrice(mkadKm: number | null | undefined): number {
  return (
    CANVAS_COURIER_MSK_PRICE +
    Math.max(0, mkadKm ?? 0) * CANVAS_COURIER_KM_PRICE
  );
}

/** Строка «Получение» в примечании заявки. */
export function courierReceiveText(mkadKm: number | null | undefined): string {
  const price = canvasCourierPrice(mkadKm);
  if (mkadKm == null) {
    return `доставка до двери — ${price} ₽ в пределах МКАД. ⚠ Точку на карте клиент не поставил: проверьте адрес, за МКАД +${CANVAS_COURIER_KM_PRICE} ₽ за км`;
  }
  return mkadKm > 0
    ? `доставка до двери, ${mkadKm} км за МКАД — ${price} ₽ (${CANVAS_COURIER_MSK_PRICE} + ${mkadKm} × ${CANVAS_COURIER_KM_PRICE})`
    : `доставка до двери в пределах МКАД — ${price} ₽`;
}

/** С какой суммы позиций доставка бесплатна, ₽. */
export const FREE_DELIVERY_FROM = 1200;

/**
 * Порог для товара. 0 — порога нет, доставка в пункт выдачи всегда платная.
 *
 * Футболка стоит ровно 1 200 ₽, и порог «доставка в подарок» срабатывал бы
 * на каждом заказе. Сайт убрал его 14.12.2026, а CRM нет — и 17.12 клиенту,
 * который видел на сайте 1 500 ₽, пришло «Доставка Ozon ПВЗ — бесплатно»
 * (заказ 20261217-162). Правило в одном месте, чтобы это не повторилось.
 */
export function freeDeliveryFrom(
  productCategory: string | null | undefined,
): number {
  return productCategory === 'TSHIRT' ? 0 : FREE_DELIVERY_FROM;
}

/**
 * Сколько стоит доставка этому заказу.
 *
 * Считается от суммы позиций, а не от итога с доставкой: иначе доплата
 * сама себя проталкивала бы через порог.
 */
export function leadDeliveryCost(params: {
  yandexPvz: boolean;
  /** Сумма позиций заказа, без доставки. */
  positionsTotal: number;
  /** Цена доставки из настроек CRM. */
  price: number;
  /** Товар заказа: у футболок порога бесплатной доставки нет. */
  productCategory: string | null | undefined;
}): number {
  if (!params.yandexPvz) return 0;
  const freeFrom = freeDeliveryFrom(params.productCategory);
  if (freeFrom > 0 && params.positionsTotal >= freeFrom) return 0;
  return Math.max(0, Math.trunc(params.price));
}
