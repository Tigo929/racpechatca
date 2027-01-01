import { ConflictException, NotFoundException } from '@nestjs/common';
import { OrderPhotoService } from 'src/order-photo/order-photo.service';
import { PartnerSettingsService } from 'src/partner/partner-settings.service';
import { PrismaService } from 'src/prisma/prisma.service';
import { TelegramService } from 'src/telegram/telegram.service';
import { YandexCheckoutService } from './yandex-checkout.service';

type Row = Record<string, unknown> & { sessionId: string; status: string };

function build() {
  const rows = new Map<string, Row>();
  const find = (where: Record<string, unknown>) =>
    [...rows.values()].find((row) =>
      Object.entries(where).every(
        ([key, value]) => (row[key] ?? null) === value,
      ),
    );
  const note = { text: 'Заявка' };
  const prisma = {
    yandexCheckout: {
      findUnique: ({ where }: { where: Record<string, unknown> }) =>
        Promise.resolve(find(where) ?? null),
      count: ({ where }: { where: Record<string, unknown> }) =>
        Promise.resolve(find(where) ? 1 : 0),
      upsert: ({
        where,
        create,
        update,
      }: {
        where: { sessionId: string };
        create: Row;
        update: Partial<Row>;
      }) => {
        const before = rows.get(where.sessionId);
        rows.set(
          where.sessionId,
          before
            ? { ...before, ...update }
            : { createdAt: new Date(), ...create, status: 'OPEN' },
        );
        return Promise.resolve({});
      },
      update: ({
        where,
        data,
      }: {
        where: { sessionId: string };
        data: Partial<Row>;
      }) => {
        rows.set(where.sessionId, {
          ...rows.get(where.sessionId)!,
          ...data,
        });
        return Promise.resolve({});
      },
      updateMany: ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: Partial<Row>;
      }) => {
        const row = find(where);
        if (row) Object.assign(row, data);
        return Promise.resolve({ count: row ? 1 : 0 });
      },
      deleteMany: () => Promise.resolve({ count: 0 }),
    },
    ozonPickupPoint: {
      findFirst: ({ where }: { where: { id: number } }) =>
        Promise.resolve(
          where.id === 5627
            ? {
                id: 5627,
                number: '56-27',
                address: 'Москва, улица Мира, 1',
                schedule: 'ежедневно 09:00–21:00',
              }
            : null,
        ),
    },
    orderPhoto: {
      findUnique: () =>
        Promise.resolve({
          id: 'o1',
          numberOrder: '20270103-007',
          note: note.text,
          status: 'NEW',
          ozonShipment: null,
        }),
      update: ({ data }: { data: { note: string } }) => {
        note.text = data.note;
        return Promise.resolve({});
      },
    },
    statusHistory: { findFirst: () => Promise.resolve(null) },
  };
  const createLead = jest
    .fn()
    .mockResolvedValue({ id: 'o1', numberOrder: '20270103-007' });
  const sendToOwner = jest.fn().mockResolvedValue(true);
  const service = new YandexCheckoutService(
    prisma as unknown as PrismaService,
    { createLead } as unknown as OrderPhotoService,
    {
      get: () => Promise.resolve({ deliveryPriceOzonPvz: 300 }),
    } as unknown as PartnerSettingsService,
    { sendToOwner } as unknown as TelegramService,
  );
  return { service, rows, createLead, sendToOwner, note };
}

const checkout = {
  sessionId: 's1',
  items: [{ id: 'print-cat-1--M', quantity: 2 }],
  lead: {
    name: 'Анна',
    phone: '+79990000000',
    delivery: 'ozon_pvz' as const,
    pickupPointId: '5627',
  },
};
const placed = {
  sessionId: 's1',
  orderId: 'y1',
  orderNumber: 12,
  paymentMethod: 'online' as const,
};

describe('YandexCheckoutService', () => {
  it('оформление само по себе заказа не заводит', async () => {
    const { service, rows, createLead } = build();
    await service.open(checkout);
    expect(createLead).not.toHaveBeenCalled();
    // Адрес пункта — из нашего справочника.
    expect(rows.get('s1')?.lead).toMatchObject({
      pickupPointNumber: '56-27',
      pickupPointAddress: 'Москва, улица Мира, 1',
    });
  });

  it('пункт закрылся — оформить нельзя', async () => {
    const { service } = build();
    await expect(
      service.open({
        ...checkout,
        lead: { ...checkout.lead, pickupPointId: '1' },
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('заказ заводится один раз, контакты после этого стираются', async () => {
    const { service, rows, createLead } = build();
    await service.open(checkout);
    expect(await service.placed(placed)).toEqual({
      numberOrder: '20270103-007',
    });
    await service.placed(placed);
    expect(createLead).toHaveBeenCalledTimes(1);
    expect(rows.get('s1')).toMatchObject({ status: 'PLACED', orderId: 'o1' });
    expect(JSON.stringify(rows.get('s1'))).not.toContain('+7999');
  });

  it('отменённое оформление заказом не становится', async () => {
    const { service, createLead } = build();
    await service.open(checkout);
    await service.cancelSession('s1');
    await service.cancelSession('s1');
    await expect(service.placed(placed)).rejects.toBeInstanceOf(
      ConflictException,
    );
    await expect(service.open(checkout)).rejects.toMatchObject({
      response: { cancelled: true },
    });
    expect(createLead).not.toHaveBeenCalled();
  });

  it('об отмене заказа владелец узнаёт один раз', async () => {
    const { service, sendToOwner, note } = build();
    await service.open(checkout);
    await service.placed(placed);
    await service.cancelOrder('y1');
    await service.cancelOrder('y1');
    expect(sendToOwner).toHaveBeenCalledTimes(1);
    expect(sendToOwner).toHaveBeenCalledWith(
      expect.stringMatching(/№ 12 .*20270103-007.*оплачен онлайн/),
    );
    expect(note.text).toMatch(/^❌ Покупатель отменил[^\n]+\nЗаявка$/);
    expect(await service.progress('y1')).toMatchObject({
      items: [{ id: 'print-cat-1--M', quantity: 2, refused_count: 2 }],
      delivery_statuses: [{ status: 'new' }, { status: 'cancelled' }],
    });
  });

  it('незнакомые оформления и заказы — «не найдено»', async () => {
    const { service } = build();
    await expect(service.placed(placed)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.cancelSession('нет')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.cancelOrder('нет')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
