import type { ContractorDetails } from '../api/printerTask';

/**
 * Вторая часть задания подрядчику по холстам: куда, кому, когда и сколько
 * взять с клиента. Первую — что печатать — даёт сервер (printer-task-text.ts).
 * Формулировки — те, которыми владелец писал подрядчику сам.
 */

/** Способы, при которых с клиентом встречается подрядчик. */
export function contractorMeetsClient(method: string | null): boolean {
  return method === 'PRODUCTION_MSK' || method === 'PICKUP';
}

const DELIVERY: Record<string, string> = {
  PICKUP: 'самовывоз, клиент приедет к вам',
  PRODUCTION_MSK: 'доставка по Москве до двери',
  YANDEX_PVZ: 'заберём сами и отправим в Яндекс ПВЗ',
  OZON_PVZ: 'заберём сами и отправим в Ozon ПВЗ',
};

export function money(value: number): string {
  return `${Math.round(value).toLocaleString('ru-RU')} ₽`;
}

export function contractorTaskText(
  itemsText: string,
  method: string | null,
  details: ContractorDetails,
  mkadKm?: number | null,
): string {
  const receive = method ? (DELIVERY[method] ?? method) : 'уточню';
  const lines = [
    itemsText.trim(),
    '',
    `Получение: ${method === 'PRODUCTION_MSK' && (mkadKm ?? 0) > 0 ? `доставка до двери, ${mkadKm} км за МКАД` : receive}`,
  ];
  if (contractorMeetsClient(method)) {
    const who = [details.name.trim(), details.phone.trim()].filter(Boolean).join(', ');
    if (method === 'PRODUCTION_MSK') lines.push(`Адрес: ${details.address.trim() || 'уточню'}`);
    if (who) lines.push(`${method === 'PICKUP' ? 'Заберёт' : 'Получатель'}: ${who}`);
    if (details.wish.trim()) lines.push(`Когда удобно: ${details.wish.trim()}`);
    lines.push(
      details.collect > 0
        ? `Остаток оплаты: ${money(details.collect)} — возьмите с клиента на свой счёт`
        : 'Оплата: клиент всё оплатил, брать с него ничего не нужно',
    );
  }
  return lines.join('\n');
}

/** Чего не хватает, чтобы подрядчик довёз холст без лишних вопросов. */
export function missingForDelivery(method: string | null, details: ContractorDetails): string[] {
  if (method !== 'PRODUCTION_MSK') return [];
  return [
    ...(details.address.trim() ? [] : ['адрес']),
    ...(details.phone.trim() ? [] : ['телефон']),
  ];
}
