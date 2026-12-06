import { Logger } from '@nestjs/common';
import { Prisma } from 'src/generated/prisma/client';
import type { PrismaService } from 'src/prisma/prisma.service';
import { extractContact } from './client-contact';
import { samePersonOrders, type ClientIdentitySource } from './client-identity';

/**
 * Запомненная доставка: пункт Ozon и получатель с прошлого заказа клиента
 * (просьба владельца 06.12.2026).
 *
 * Клиент, который уже получал посылку в пункте Ozon, второй раз диктовать
 * адрес и телефон не должен. Новый заказ с доставкой «Ozon ПВЗ», где пункт
 * не выбран, получает пункт и получателя с последнего такого заказа того же
 * человека. В подтверждении клиент видит эти данные и может поправить
 * (client-message.ts, deliveryLines).
 *
 * Только заполняем пустое: выбранное клиентом на сайте или вписанное
 * менеджером не трогаем никогда.
 */

export interface DeliveryData {
  pickupPointId: string | null;
  pickupPointNumber: string | null;
  pickupPointAddress: string | null;
  pickupPointSchedule: string | null;
  recipientName: string | null;
  recipientPhone: string | null;
}

export interface DeliveryOrder extends Partial<DeliveryData> {
  deliveryMethod: string;
}

const blank = (v: string | null | undefined) => !v?.trim();

/** У заказа выбран пункт Ozon. */
export function hasOzonPoint(o: Partial<DeliveryData>): boolean {
  return !blank(o.pickupPointId) || !blank(o.pickupPointNumber);
}

/** Что подставить в заказ из запомненной доставки; null — нечего. */
export function rememberedDeliveryPatch(
  target: DeliveryOrder,
  remembered: Partial<DeliveryData> | null | undefined,
): Partial<DeliveryData> | null {
  if (target.deliveryMethod !== 'OZON_PVZ' || !remembered) return null;
  const patch: Partial<DeliveryData> = {};
  // Пункт — целиком из одного источника: номер от одного пункта, а адрес от
  // другого отправил бы посылку не туда.
  if (!hasOzonPoint(target) && hasOzonPoint(remembered)) {
    patch.pickupPointId = remembered.pickupPointId ?? null;
    patch.pickupPointNumber = remembered.pickupPointNumber ?? null;
    patch.pickupPointAddress = remembered.pickupPointAddress ?? null;
    patch.pickupPointSchedule = remembered.pickupPointSchedule ?? null;
  }
  if (blank(target.recipientName) && !blank(remembered.recipientName))
    patch.recipientName = remembered.recipientName!;
  if (blank(target.recipientPhone) && !blank(remembered.recipientPhone))
    patch.recipientPhone = remembered.recipientPhone!;
  return Object.keys(patch).length ? patch : null;
}

/** Последний заказ человека с пунктом Ozon. */
export function latestOzonDelivery<
  T extends DeliveryOrder & { createdAt: Date },
>(orders: readonly T[]): T | null {
  return (
    [...orders]
      .filter((o) => o.deliveryMethod === 'OZON_PVZ' && hasOzonPoint(o))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null
  );
}

const SELECT = {
  id: true,
  numberOrder: true,
  createdAt: true,
  sourceOrder: true,
  communicationPlatform: true,
  urlCommunication: true,
  clientTelegram: true,
  note: true,
  deliveryMethod: true,
  pickupPointId: true,
  pickupPointNumber: true,
  pickupPointAddress: true,
  pickupPointSchedule: true,
  recipientName: true,
  recipientPhone: true,
} satisfies Prisma.OrderPhotoSelect;

const logger = new Logger('DeliveryMemory');

/**
 * Подставить в заказ пункт Ozon и получателя с прошлого заказа клиента.
 *
 * Источник — живые заказы того же человека (та же цепочка примет, что у
 * отзывов), а если их удалили — карточка контакта (ClientContact). Возвращает
 * номер заказа-источника или «контакт», null — ничего не подставлено.
 * Ошибки не бросает: заказ важнее подсказки.
 */
export async function fillDeliveryFromHistory(
  prisma: PrismaService,
  orderId: string,
): Promise<string | null> {
  try {
    const target = await prisma.orderPhoto.findUnique({
      where: { id: orderId },
      select: SELECT,
    });
    if (!target || target.deliveryMethod !== 'OZON_PVZ') return null;
    if (
      hasOzonPoint(target) &&
      !blank(target.recipientName) &&
      !blank(target.recipientPhone)
    )
      return null;

    const all = await prisma.orderPhoto.findMany({
      where: { deliveryMethod: 'OZON_PVZ' },
      select: SELECT,
    });
    const pool: (typeof target)[] = all.some((o) => o.id === target.id)
      ? all
      : [...all, target];
    const past = latestOzonDelivery(
      samePersonOrders<ClientIdentitySource & typeof target>(pool, target.id),
    );

    let remembered: Partial<DeliveryData> | null = past;
    let from: string | null = past?.numberOrder ?? null;
    if (!remembered) {
      const key = extractContact(target)?.identityKey;
      const contact = key
        ? await prisma.clientContact.findUnique({ where: { identityKey: key } })
        : null;
      if (contact && hasOzonPoint(contact)) {
        remembered = contact;
        from = 'контакт';
      }
    }

    const patch = rememberedDeliveryPatch(target, remembered);
    if (!patch) return null;
    // Пока искали, менеджер мог вписать своё — пишем только в пустое.
    const done = await prisma.orderPhoto.updateMany({
      where: {
        id: target.id,
        ...(patch.pickupPointId !== undefined
          ? { pickupPointId: null, pickupPointNumber: null }
          : {}),
      },
      data: patch,
    });
    if (!done.count) return null;
    logger.log(
      `Заказ ${target.numberOrder}: пункт Ozon / получатель подставлены из ${from}`,
    );
    return from;
  } catch (error) {
    logger.warn(
      `Заказ ${orderId}: прошлую доставку подставить не удалось: ${(error as Error).message}`,
    );
    return null;
  }
}
