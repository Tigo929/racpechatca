import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';

/**
 * Клиенты — в контакты Telegram-аккаунта (01.12.2026, просьба владельца).
 *
 * Аккаунт, которым greeter пишет клиентам, видел только ники. В контактах
 * человек виден по имени и номеру заказа, его проще найти и ему проще
 * написать руками. CRM отдаёт очередь (новые клиенты первыми), воркер
 * добавляет по одному с паузой и возвращает итог.
 *
 * По нику — если он есть; иначе по телефону (так находятся и клиенты из
 * MAX, у которых тоже есть Telegram).
 */

export const TG_CONTACT_STATUSES = [
  'added',
  'not_found',
  'privacy',
  'flood',
  'error',
] as const;
export type TgContactStatus = (typeof TG_CONTACT_STATUSES)[number];

export function isTgContactStatus(v: string): v is TgContactStatus {
  return (TG_CONTACT_STATUSES as readonly string[]).includes(v);
}

export interface PendingTgContact {
  id: string;
  username: string | null;
  phone: string | null;
  firstName: string;
  lastName: string;
}

const FLOOD_RETRY_MS = 60 * 60 * 1000;

/** Имя контакта: имя клиента, а нет его — ник или телефон. */
export function contactNames(c: {
  name: string | null;
  telegram: string | null;
  phone: string | null;
  lastOrder: string | null;
}): { firstName: string; lastName: string } {
  const firstName = (
    c.name?.trim() ||
    (c.telegram ? `@${c.telegram}` : '') ||
    c.phone ||
    'Клиент'
  ).slice(0, 64);
  const lastName = c.lastOrder ? `Распечатка ${c.lastOrder}` : 'Распечатка';
  return { firstName, lastName };
}

@Injectable()
export class TelegramContactsService {
  private readonly logger = new Logger(TelegramContactsService.name);

  constructor(private readonly prisma: PrismaService) {}

  async pending(limit: number): Promise<PendingTgContact[]> {
    const rows = await this.prisma.clientContact.findMany({
      where: {
        AND: [
          { OR: [{ telegram: { not: null } }, { phone: { not: null } }] },
          {
            OR: [
              { tgContactStatus: null },
              {
                tgContactStatus: 'flood',
                tgContactAt: { lte: new Date(Date.now() - FLOOD_RETRY_MS) },
              },
            ],
          },
        ],
      },
      // Новые — первыми: их и просили, а давние подождут своей очереди.
      orderBy: [{ firstOrderAt: { sort: 'desc', nulls: 'last' } }],
      take: Math.max(1, Math.min(limit, 20)),
      select: {
        id: true,
        name: true,
        telegram: true,
        phone: true,
        orders: {
          orderBy: { orderCreatedAt: 'desc' },
          take: 1,
          select: { numberOrder: true },
        },
      },
    });
    return rows.map((c) => ({
      id: c.id,
      username: c.telegram,
      phone: c.telegram ? null : c.phone,
      ...contactNames({
        name: c.name,
        telegram: c.telegram,
        phone: c.phone,
        lastOrder: c.orders[0]?.numberOrder ?? null,
      }),
    }));
  }

  async mark(id: string, status: TgContactStatus): Promise<void> {
    await this.prisma.clientContact.update({
      where: { id },
      data: { tgContactStatus: status, tgContactAt: new Date() },
    });
    if (status !== 'added') {
      this.logger.warn(`Контакт ${id}: в Telegram не добавлен (${status})`);
    }
  }
}
