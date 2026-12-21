/** Каждый километр за МКАД, ₽. Совпадает с CANVAS_COURIER_KM_PRICE в crm-new. */
export const MKAD_KM_PRICE = 50;

export function mkadText(km: number | null | undefined): string {
  if (km == null) return 'не уточнили';
  return km > 0 ? `${km} км за МКАД` : 'в пределах МКАД';
}
