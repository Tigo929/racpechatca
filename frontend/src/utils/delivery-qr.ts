import type { OrderPhoto } from '../types/index';

/**
 * Нужно ли в заявке футболки поле «QR доставки Ozon».
 *
 * QR есть только у доставки в пункт Ozon: при самовывозе и Яндексе его нет.
 * У заказов с маркетплейса стикер отправления свой.
 * Приложенный файл показываем при любой доставке: портал исполнителя его
 * видит, и менеджеру нужно чем его убрать, если клиент передумал.
 */
export const needsDeliveryQr = (
  order: Pick<OrderPhoto, 'deliveryMethod' | 'deliveryQrFile' | 'isMarketplacePrint'>,
): boolean =>
  !order.isMarketplacePrint &&
  (order.deliveryMethod === 'OZON_PVZ' || Boolean(order.deliveryQrFile));
