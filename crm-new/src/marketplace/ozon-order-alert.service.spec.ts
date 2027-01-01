import { PrismaService } from 'src/prisma/prisma.service';
import { TelegramService } from 'src/telegram/telegram.service';
import { MarketplaceAccountService } from './marketplace-account.service';
import { OzonOrderAlertService } from './ozon-order-alert.service';
import { OzonOrdersService } from './ozon/ozon-orders.service';

const now = new Date('2027-01-05T12:00:00Z');

interface Row {
  id: string;
  createdAt: Date;
  sentAt: Date | null;
  marketplaceAccountId: string;
  orderNumber: string;
  body: string;
}

function build() {
  const rows: Row[] = [];
  const sendToOwner = jest.fn().mockResolvedValue(true);
  const list = jest.fn().mockResolvedValue({
    orders: [
      {
        postingNumber: '1-1',
        orderNumber: '1',
        group: 'to_ship',
        createdAt: now.toISOString(),
        shipmentDate: null,
        warehouse: null,
        items: [],
      },
    ],
  });
  const prisma = {
    marketplaceAccount: { findMany: () => Promise.resolve([{ id: 'acc' }]) },
    ozonOrderAlert: {
      createMany: ({ data }: { data: Omit<Row, 'id' | 'createdAt'>[] }) => {
        for (const row of data) {
          if (rows.some((r) => r.orderNumber === row.orderNumber)) continue;
          rows.push({
            ...row,
            id: row.orderNumber,
            createdAt: now,
            sentAt: null,
          });
        }
        return Promise.resolve({});
      },
      findMany: () => Promise.resolve(rows.filter((r) => !r.sentAt)),
      update: ({ where }: { where: { id: string } }) => {
        rows.find((r) => r.id === where.id)!.sentAt = now;
        return Promise.resolve({});
      },
    },
  };
  const service = new OzonOrderAlertService(
    prisma as unknown as PrismaService,
    {
      credentials: () => Promise.resolve({}),
    } as unknown as MarketplaceAccountService,
    { list } as unknown as OzonOrdersService,
    { sendToOwner } as unknown as TelegramService,
  );
  return { service, rows, sendToOwner, list };
}

describe('сообщение владельцу о новом заказе Ozon', () => {
  it('уходит один раз, сколько бы проходов ни было', async () => {
    const { service, sendToOwner } = build();
    await service.pollOnce(now);
    await service.pollOnce(now);
    expect(sendToOwner).toHaveBeenCalledTimes(1);
  });

  it('Telegram не ответил — уйдёт на следующем проходе', async () => {
    const { service, rows, sendToOwner } = build();
    sendToOwner.mockResolvedValueOnce(false);
    await service.pollOnce(now);
    expect(rows[0].sentAt).toBeNull();
    await service.pollOnce(now);
    expect(rows[0].sentAt).not.toBeNull();
    expect(sendToOwner).toHaveBeenCalledTimes(2);
  });

  it('Ozon не ответил — ждущие сообщения всё равно уходят', async () => {
    const { service, sendToOwner, list } = build();
    sendToOwner.mockResolvedValueOnce(false);
    await service.pollOnce(now);
    list.mockRejectedValueOnce(new Error('429'));
    await service.pollOnce(now);
    expect(sendToOwner).toHaveBeenCalledTimes(2);
  });
});
