import type { ClientContact } from '../../api/clientContacts';

type Delivery = Pick<
  ClientContact,
  | 'pickupPointId'
  | 'pickupPointNumber'
  | 'pickupPointAddress'
  | 'pickupPointSchedule'
  | 'recipientName'
  | 'recipientPhone'
  | 'deliveryAt'
>;

/**
 * Последняя доставка клиента в пункт Ozon — в карточке «Клиенты»
 * (просьба владельца 06.12.2026).
 *
 * Ровно эти пункт и получателя CRM сама подставит в новый заказ клиента с
 * доставкой «Ozon ПВЗ», если пункт в нём не выбран (crm-new
 * order-photo/delivery-memory.ts). Здесь видно заранее, что подставится.
 */
export function ClientDelivery({ c }: { c: Delivery }) {
  const number = c.pickupPointNumber?.trim();
  const address = c.pickupPointAddress?.trim();
  const id = c.pickupPointId?.trim();
  if (!number && !address && !id) return null;

  const place = address
    ? number
      ? `${address} (пункт ${number})`
      : address
    : `пункт ${number ?? id}`;
  const who = [c.recipientName?.trim(), c.recipientPhone?.trim()]
    .filter(Boolean)
    .join(', ');
  const schedule = c.pickupPointSchedule?.trim();

  return (
    <div className="space-y-0.5 rounded-md bg-blue-50 px-2.5 py-1.5 text-xs text-blue-900">
      <div>
        <span className="font-medium">📍 Ozon ПВЗ:</span> {place}
        {schedule && <span className="text-blue-800/60"> · {schedule}</span>}
      </div>
      {who && (
        <div>
          <span className="font-medium">👤 Получатель:</span> {who}
        </div>
      )}
      <div className="text-blue-800/60">
        {c.deliveryAt
          ? `С заказа от ${new Date(c.deliveryAt).toLocaleDateString('ru-RU')}. `
          : ''}
        Подставится в новый заказ с доставкой «Ozon ПВЗ».
      </div>
    </div>
  );
}
