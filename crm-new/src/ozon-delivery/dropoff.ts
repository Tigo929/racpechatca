/**
 * Куда мы сами сдаём посылки Ozon (18.12.2026).
 *
 * Пунктов сдачи два: футболки — на Верхней Первомайской, там же их печатают;
 * фото и холсты — на Сиреневом бульваре. В Ozon пункт сдачи задаёт «метод
 * доставки» (shipment_method_id), и этикетка действует только для него.
 *
 * Ищем метод по номеру пункта, а не берём первый из списка: пока метод был
 * один, этого хватало, а со вторым фото уехали бы на этикетке футболок.
 *
 * Пункт по товару — только умолчание: в карточке владелец может выбрать
 * другой для конкретной посылки (19.12.2026).
 */
export const DROPOFF_CODES = ['PERVOMAYSKAYA', 'SIRENEVY'] as const;
export type DropoffCode = (typeof DROPOFF_CODES)[number];

export interface Dropoff {
  code: DropoffCode;
  /** dropoff_point_id в Ozon — не путать с номером пункта выдачи клиента. */
  pointId: number;
  address: string;
}

const SIRENEVY: Dropoff = {
  code: 'SIRENEVY',
  pointId: 1020005037892380,
  address: 'Сиреневый бульвар, 4/1',
};

const PERVOMAYSKAYA: Dropoff = {
  code: 'PERVOMAYSKAYA',
  pointId: 1020005000235224,
  address: 'Верхняя Первомайская улица, 47',
};

/** Все пункты — для списка в карточке. */
export const DROPOFFS: readonly Dropoff[] = [PERVOMAYSKAYA, SIRENEVY];

/** Куда нести новую посылку: выбранный пункт, иначе обычный для товара. */
export function dropoffFor(
  category: string | null | undefined,
  chosen?: string | null,
): Dropoff {
  return (
    DROPOFFS.find((d) => d.code === chosen) ??
    (category === 'TSHIRT' ? PERVOMAYSKAYA : SIRENEVY)
  );
}

/** Посылки, созданные до второго пункта: адрес в них не записан. */
export const LEGACY_DROPOFF_ADDRESS = SIRENEVY.address;

/** Метод доставки из ответа /v1/shipment-method/search. */
export interface ShipmentMethod {
  shipment_method_id: number;
  status?: string;
  type?: { dropoff?: { dropoff_point_id?: number } | null } | null;
}

/** Действующий метод со сдачей в этот пункт; null — такого в кабинете нет. */
export function methodFor(
  methods: readonly ShipmentMethod[] | undefined,
  dropoff: Dropoff,
): number | null {
  const found = methods?.find(
    (m) =>
      m.status === 'active' &&
      m.type?.dropoff?.dropoff_point_id === dropoff.pointId,
  );
  return found?.shipment_method_id ?? null;
}
