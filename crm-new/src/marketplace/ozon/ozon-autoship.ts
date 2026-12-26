import type { OzonOrderGroup } from './ozon-order-status';

/**
 * Пора ли отправить отправление на сборку в кабинет площадки.
 *
 * «Передан в производство» в CRM и «Собрать» в Seller — одно решение,
 * принимаемое дважды: сначала в CRM, потом руками в кабинете. Второе
 * забывается, и отправление висит в «ждёт отгрузки», пока не сгорит срок
 * отгрузки — а это уже деньги и рейтинг продавца.
 *
 * Правило живёт отдельной функцией, а не условием внутри сервиса, потому
 * что ошибка здесь не тихая, а необратимая: сборку в Ozon не отменить.
 * Лишнее «да» означает, что площадка считает посылку собранной, а футболка
 * ещё не напечатана, — и срок начинает идти против нас.
 */

/**
 * Статус CRM, означающий «печать отдана, посылку можно собирать».
 *
 * Ровно один, а не список. У маркетплейсного заказа SENT и значит «передан
 * в производство» — тот самый момент, который владелец и называет. Брать
 * статусы «после» нельзя: заказ попадает в них и нашей автоматикой
 * (COMPLETED ставит сверка с площадкой уже по факту отгрузки), и тогда
 * правило срабатывало бы на том, что площадка и так сделала.
 */
const SHIPPABLE_STATUS = 'SENT';

/**
 * Статусы, в которых заказ у исполнителя. Годятся, только если задание ему
 * действительно ушло (sentToContractor): Ozon мог не ответить в минуту
 * отправки, а исполнитель — уже нажать «В работе», и сверка должна
 * дособрать такое отправление, а не забыть его.
 */
const CONTRACTOR_STATUSES: ReadonlySet<string> = new Set([
  SHIPPABLE_STATUS,
  'IN_PROGRESS',
  'PRINTED',
  'READY',
]);

/**
 * «Ожидает сборки» — единственный статус площадки, из которого отправление
 * собирают. «Ожидает отгрузки» — уже собрано, остальные ещё не готовы, и
 * попытка вернула бы отказ и ложную тревогу владельцу.
 */
export const AWAITING_ASSEMBLY = 'awaiting_packaging';

/**
 * Состояние отправления, из которого сборка возможна.
 *
 * Только «ждёт отгрузки». Везут, доставлено, отменено, арбитраж — сборка
 * там либо невозможна, либо бессмысленна, и попытка вернула бы отказ.
 */
const SHIPPABLE_GROUP: OzonOrderGroup = 'to_ship';

/**
 * Склады, где посылку собирают только после отправки задания исполнителю.
 *
 * 24.12.2026 владелец просил ничего здесь не собирать само: заказ ждёт
 * согласования макета в «Ожидает сборки». 26.12.2026 уточнил момент:
 * согласовал, прикрепил фото, нажал «Отправить исполнителю» — и заказ сразу
 * в «Ожидает отгрузки». Один статус «Передан в производство», поставленный
 * руками без отправки, здесь по-прежнему ничего не собирает.
 */
export const CONTRACTOR_ONLY_WAREHOUSE_IDS: ReadonlySet<string> = new Set([
  '1020005039002830', // Кастом Первомай: футболки «на заказ»
  '1020005039000140', // амир-казань: все заказы
]);

export interface AutoshipCandidate {
  /** Статус заказа в CRM. */
  status: string;
  /** Уже пробовали отправить на сборку (успешно или с отказом). */
  marketplaceShipRequestedAt?: Date | null;
  /** Группа состояния отправления; пусто — отправление не нашли. */
  marketplaceGroup?: string | null;
  /** Статус как его назвал Ozon; пусто — судим только по группе. */
  marketplaceStatus?: string | null;
  /** Позиции отправления: без них нечего класть в упаковку. */
  items?: { sku: string | null; quantity: number }[];
  /** Склад отправления в Ozon (warehouse_id строкой). */
  warehouseId?: string | null;
  /** Задание ушло исполнителю кнопкой (executorSentAt заполнен). */
  sentToContractor?: boolean;
}

export function shouldShipToAssembly(order: AutoshipCandidate): boolean {
  if (order.marketplaceShipRequestedAt) return false;
  const inProduction = order.sentToContractor
    ? CONTRACTOR_STATUSES.has(order.status)
    : order.status === SHIPPABLE_STATUS;
  if (!inProduction) return false;
  if (order.marketplaceGroup !== SHIPPABLE_GROUP) return false;
  // «Ждёт отгрузки» — это и «не собрано», и «уже собрано, ждёт курьера».
  // Собирать второй раз нечего: площадка ответит отказом, а владелец
  // получит ложную тревогу «не ушло на сборку».
  if (order.marketplaceStatus && order.marketplaceStatus !== AWAITING_ASSEMBLY)
    return false;
  if (
    !order.sentToContractor &&
    order.warehouseId &&
    CONTRACTOR_ONLY_WAREHOUSE_IDS.has(order.warehouseId)
  ) {
    return false;
  }
  // Упаковка описывается позициями. Отправление без них — либо ответ
  // площадки не разобрался, либо это не наш товар: не угадываем.
  return packageProducts(order.items ?? []).length > 0;
}

/**
 * Позиции для одной упаковки в том виде, в каком их ждёт Ozon.
 *
 * Собираем всё отправление одной упаковкой: мы и правда кладём заказ в
 * одну коробку. Делить на несколько посылок — отдельное решение склада, и
 * автоматика его принимать не должна.
 *
 * `product_id` у метода сборки — это sku позиции отправления, а не наш
 * артикул. Позиция без sku выбрасывается: подставить вместо него offer_id
 * значило бы собрать не тот товар.
 */
export function packageProducts(
  items: { sku: string | null; quantity: number }[],
): { product_id: number; quantity: number }[] {
  const products: { product_id: number; quantity: number }[] = [];
  for (const item of items) {
    const sku = Number(item.sku);
    if (!Number.isSafeInteger(sku) || sku <= 0) continue;
    if (!Number.isSafeInteger(item.quantity) || item.quantity <= 0) continue;
    products.push({ product_id: sku, quantity: item.quantity });
  }
  return products;
}
