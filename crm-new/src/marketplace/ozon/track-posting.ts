import type { PrismaService } from 'src/prisma/prisma.service';
import { marketplaceStage } from './marketplace-stage';
import type { OzonOrderView } from './ozon-orders.service';

/** Что о посылке уже записано. */
export interface TrackedPosting {
  stage: string;
  status: string;
  substatus: string | null;
  shippedAt: Date | null;
  arrivedAt: Date | null;
}

/**
 * Где посылка сейчас. Пишем только перемены: сверка ходит каждые 15
 * минут, и переписывать одно и то же незачем.
 *
 * Даты — наши, а не площадки: Ozon отдаёт в списке только «передано в
 * доставку», а когда посылка легла в пункт, не говорит. Погрешность —
 * один проход сверки.
 */
export async function trackPosting(
  prisma: Pick<PrismaService, 'marketplaceTracking'>,
  orderId: string,
  before: TrackedPosting | null,
  posting: OzonOrderView,
): Promise<void> {
  const stage = marketplaceStage(posting);
  if (
    before?.stage === stage &&
    before.status === posting.status &&
    before.substatus === posting.substatus
  ) {
    return;
  }
  const now = new Date();
  const onTheWay =
    stage === 'IN_TRANSIT' ||
    stage === 'AT_PICKUP_POINT' ||
    stage === 'DELIVERED';
  const shipped = posting.deliveringDate
    ? new Date(posting.deliveringDate)
    : now;
  const data = {
    stage,
    status: posting.status,
    substatus: posting.substatus,
    shippedAt: before?.shippedAt ?? (onTheWay ? shipped : null),
    arrivedAt: before?.arrivedAt ?? (stage === 'AT_PICKUP_POINT' ? now : null),
    products: posting.items.map(({ offerId, sku }) => ({ offerId, sku })),
  };
  await prisma.marketplaceTracking.upsert({
    where: { orderId },
    create: { orderId, ...data },
    update: data,
  });
}
