import type { Prisma } from 'src/generated/prisma/client';
import {
  EnumApprovalStatus,
  EnumProductCategory,
  EnumStatus,
  type EnumApprovalSide,
} from 'src/generated/prisma/enums';
import {
  filledSides,
  parseSides,
  type ApprovalSideState,
} from 'src/approval/approval-state';
import { tshirtColorKey, tshirtColorLabel } from 'src/order-photo/tshirt-color';
import type { PartnerAction } from 'src/telegram/partner-action.service';
import { PRINT_LOCATION_LABELS, PRINT_TYPE_LABELS } from './partner-payload';
import { settlePosition, type PositionSettlement } from './partner-settlement';
import {
  isPartnerFreePosition,
  settlementPositions,
} from './settlement-positions';

/**
 * Заявка глазами портала исполнителя.
 *
 * Клиента здесь нет совсем: ни имени, ни телефона, ни адреса, ни суммы
 * заказа. Примечание заказа тоже не отдаём — менеджеры пишут в него
 * телефоны. Комментарий — только тот, что стоит на листе для исполнителя.
 */

/**
 * Какие заявки его: те, что бот отправил в тему «Тз».
 *
 * Заказы Ozon бот шлёт в другую тему, и в портал они не идут. Кнопка
 * «Отправить исполнителю» запоминает номер сообщения — он и есть признак.
 */
export const PRODUCTION_ORDER_SCOPE = {
  productCategory: EnumProductCategory.TSHIRT,
  isMarketplacePrint: false,
  partnerTgMessageId: { not: null },
} satisfies Prisma.OrderPhotoWhereInput;

export const productionOrderSelect = {
  id: true,
  numberOrder: true,
  createdAt: true,
  updatedAt: true,
  executorSentAt: true,
  sourceOrder: true,
  status: true,
  deadline: true,
  tshirtModel: true,
  techSpecPhotoPath: true,
  techSpecPhotoPaths: true,
  deliveryQrFile: true,
  partnerTgChatId: true,
  partnerTgMessageId: true,
  tshirtItems: { orderBy: { createdAt: 'asc' } },
  items: { orderBy: { createdAt: 'asc' } },
  approvals: {
    // Черновик ещё двигают: печатать по нему нельзя.
    where: { status: { not: EnumApprovalStatus.DRAFT } },
    orderBy: { version: 'desc' },
    select: {
      id: true,
      itemId: true,
      version: true,
      updatedAt: true,
      shirtColor: true,
      shirtSize: true,
      comment: true,
      sides: true,
    },
  },
} satisfies Prisma.OrderPhotoSelect;

export type ProductionOrder = Prisma.OrderPhotoGetPayload<{
  select: typeof productionOrderSelect;
}>;

const SOURCES: Record<string, { code: string; label: string }> = {
  AVITO: { code: 'avito', label: 'Авито' },
  WEBSITE: { code: 'website', label: 'Сайт' },
  LOCAL: { code: 'local', label: 'Напрямую' },
  OZON: { code: 'ozon', label: 'Ozon' },
  WB: { code: 'wildberries', label: 'Wildberries' },
};

/** Статусы, с которых исполнитель может двигать заявку. Дальше — уже наши шаги. */
const OPEN_STATUS: Partial<
  Record<EnumStatus, { code: string; label: string }>
> = {
  LEAD: { code: 'sent', label: 'Передано исполнителю' },
  NEW: { code: 'sent', label: 'Передано исполнителю' },
  APPROVAL_SENT: { code: 'sent', label: 'Передано исполнителю' },
  FOLDER_STRUCTURE_CREATED: { code: 'sent', label: 'Передано исполнителю' },
  SENT: { code: 'sent', label: 'Передано исполнителю' },
  IN_PROGRESS: { code: 'in_progress', label: 'В работе' },
  PROBLEM: { code: 'in_progress', label: 'В работе' },
  PRINTED: { code: 'printed', label: 'Напечатано' },
  READY: { code: 'ready', label: 'Готово' },
};

export function productionStatus(status: EnumStatus) {
  if (status === EnumStatus.CANCELLED) {
    return { code: 'cancelled', label: 'Отменено' };
  }
  return OPEN_STATUS[status] ?? { code: 'closed', label: 'Закрыто' };
}

export function isOpenForPartner(status: EnumStatus): boolean {
  return status in OPEN_STATUS;
}

/** Что присылает портал → какая это кнопка в Telegram. */
export const PRODUCTION_ACTIONS = {
  in_progress: 'work',
  printed: 'printed',
  ready: 'ready',
  not_ready: 'not_ready',
} satisfies Record<string, PartnerAction>;

export type ProductionStatusCode = keyof typeof PRODUCTION_ACTIONS;

export interface ProductionPrint {
  approvalId: string;
  itemId: string | null;
  side: EnumApprovalSide;
  state: ApprovalSideState & { printFile: string };
}

type Approval = ProductionOrder['approvals'][number];

/**
 * К какой футболке относится макет.
 *
 * Обычно связь записана. Но если позицию пересоздали правкой заказа, она
 * пустая — тогда ищем футболку по цвету и размеру, и только однозначно:
 * чужой принт на позиции хуже, чем принт без позиции.
 */
function approvalItemId(
  order: Pick<ProductionOrder, 'tshirtItems'>,
  approval: Approval,
): string | null {
  if (approval.itemId) return approval.itemId;
  if (order.tshirtItems.length === 1) return order.tshirtItems[0].id;
  const same = order.tshirtItems.filter(
    (item) =>
      item.size === approval.shirtSize &&
      tshirtColorKey(item.color) === tshirtColorKey(approval.shirtColor),
  );
  return same.length === 1 ? same[0].id : null;
}

type OrderPrints = Pick<ProductionOrder, 'tshirtItems' | 'approvals'>;

/** Действующие макеты: у каждой футболки последняя готовая версия. */
function currentApprovals(order: OrderPrints) {
  const seen = new Set<string>();
  return order.approvals
    .map((approval) => ({
      approval,
      itemId: approvalItemId(order, approval),
    }))
    .filter(({ approval, itemId }) => {
      const key =
        itemId ??
        `${tshirtColorKey(approval.shirtColor)}|${approval.shirtSize}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/** Принты заявки: по одному на сторону каждой футболки. */
export function productionPrints(order: OrderPrints): ProductionPrint[] {
  return currentApprovals(order).flatMap(({ approval, itemId }) =>
    filledSides(parseSides(approval.sides)).map(({ side, state }) => ({
      approvalId: approval.id,
      itemId,
      side,
      state: state as ProductionPrint['state'],
    })),
  );
}

/** Правка макета заказ не трогает, поэтому дату берём самую позднюю из всех. */
export function productionUpdatedAt(order: {
  updatedAt: Date;
  approvals: { updatedAt: Date }[];
}): Date {
  return order.approvals.reduce(
    (latest, { updatedAt }) => (updatedAt > latest ? updatedAt : latest),
    order.updatedAt,
  );
}

export const cm = (mm: number): number => Math.round(mm * 10) / 100;

const ZERO = { share: 0, materials: 0, total: 0 };

/** Те же цифры, что в сообщении бота: «Доля», «Материалы», «К выплате». */
function payout({ partnerProfit, materials, reward }: PositionSettlement) {
  return { share: partnerProfit, materials, total: reward };
}

export function buildProductionOrder(
  order: ProductionOrder,
  partnerRateBasisPoints: number,
) {
  const cancelled = order.status === EnumStatus.CANCELLED;
  // Порядок тот же, что у items ниже: футболки, затем работы без футболки.
  const payouts = settlementPositions(order).map((position) =>
    cancelled ? ZERO : payout(settlePosition(position, partnerRateBasisPoints)),
  );
  const prints = productionPrints(order);
  const comments = new Map<string | null, string>();
  for (const { approval, itemId } of currentApprovals(order)) {
    const text = approval.comment?.trim();
    if (text) comments.set(itemId, text);
  }
  const status = productionStatus(order.status);

  const items = [
    ...order.tshirtItems.map((item) => ({
      id: item.id,
      product: 'Футболка',
      color: tshirtColorLabel(item.color),
      size: item.size,
      quantity: item.quantity,
      print_location: item.printLocation,
      print_location_label: PRINT_LOCATION_LABELS[item.printLocation],
      print_type: item.printType,
      print_type_label: PRINT_TYPE_LABELS[item.printType],
      client_item: item.clientItem,
      comment: comments.get(item.id) ?? null,
      prints: prints
        .filter((print) => print.itemId === item.id)
        .map(({ side, state }) => ({
          side,
          width_cm: cm(state.widthMm),
          height_cm: cm(state.heightMm),
        })),
    })),
    ...order.items.filter(isPartnerFreePosition).map((item) => ({
      id: item.id,
      product: item.formatPaper,
      color: null,
      size: null,
      quantity: item.quantity,
      print_location: null,
      print_location_label: null,
      print_type: null,
      print_type_label: null,
      client_item: true,
      comment: null,
      prints: [],
    })),
  ].map((item, index) => ({ ...item, payout: payouts[index] }));

  return {
    id: order.id,
    number: order.numberOrder,
    created_at: order.createdAt,
    sent_at: order.executorSentAt,
    updated_at: productionUpdatedAt(order),
    source: SOURCES[order.sourceOrder]?.code ?? 'other',
    source_label: SOURCES[order.sourceOrder]?.label ?? 'Другое',
    status: status.code,
    status_label: status.label,
    cancelled,
    deadline: order.deadline,
    model: order.tshirtModel,
    comment: [...new Set(comments.values())].join('\n') || null,
    items,
    payout: payouts.reduce(
      (sum, one) => ({
        share: sum.share + one.share,
        materials: sum.materials + one.materials,
        total: sum.total + one.total,
      }),
      ZERO,
    ),
  };
}
