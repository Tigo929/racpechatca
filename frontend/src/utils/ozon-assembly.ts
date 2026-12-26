import type { OrderPhoto } from '../types/index';

/**
 * Сборка отправления Ozon глазами карточки заказа.
 *
 * «Отправить исполнителю» сразу переводит отправление из «Ожидает сборки» в
 * «Ожидает отгрузки» (26.12.2026). Здесь — одно место, которое решает, что
 * об этом показать: и в полосе посылки, и в сообщении после отправки.
 */
type Parcel = Pick<OrderPhoto, 'marketplaceTracking' | 'marketplaceShipError'>;

/** Отправление ещё лежит в «Ожидает сборки». */
export function awaitsAssembly(order: Parcel): boolean {
  return order.marketplaceTracking?.status === 'awaiting_packaging';
}

/**
 * Почему Ozon отказал. Собрали руками после отказа — отправление ушло из
 * «Ожидает сборки», и старая причина уже ни о чём.
 */
export function assemblyProblem(order: Parcel): string | null {
  const reason = order.marketplaceShipError?.trim();
  if (!reason) return null;
  if (order.marketplaceTracking && !awaitsAssembly(order)) return null;
  return /[.!?]$/.test(reason) ? reason : `${reason}.`;
}

/** Что сказать сразу после «Отправить исполнителю». */
export function dispatchNotice(
  order: Parcel & Pick<OrderPhoto, 'marketplacePostingNumber'>,
): { ok: boolean; text: string } {
  const sent = 'Задание отправлено исполнителю';
  if (!order.marketplacePostingNumber) return { ok: true, text: sent };
  const problem = assemblyProblem(order);
  if (problem) {
    return {
      ok: false,
      text: `${sent}, но Ozon не собрал отправление: ${problem} Соберите его в кабинете.`,
    };
  }
  if (order.marketplaceTracking?.status === 'awaiting_deliver') {
    return { ok: true, text: `${sent}. В Ozon — «Ожидает отгрузки»` };
  }
  if (!order.marketplaceTracking || awaitsAssembly(order)) {
    return { ok: true, text: `${sent}. Статус в Ozon сменится в течение 15 минут` };
  }
  return { ok: true, text: sent };
}
