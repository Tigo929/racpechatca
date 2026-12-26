import { OrderPhotoService } from './order-photo.service';

/**
 * «Отправить исполнителю» в заказе с площадки (26.12.2026): задание ушло —
 * отправление Ozon сразу собирается. Не ушло — в кабинете ничего не меняем:
 * сборку не отменить.
 */
function build(over: {
  syncStatus?: string;
  status?: string;
  marketplace?: boolean;
}) {
  const steps: string[] = [];
  const order = {
    id: 'o1',
    numberOrder: '20261226-001',
    status: over.status ?? 'APPROVAL_SENT',
    productCategory: 'TSHIRT',
    isMarketplacePrint: over.marketplace ?? true,
    techSpecPhotoPaths: ['sheet.webp'],
    tshirtItems: [{ id: 't1', quantity: 1 }],
    items: [],
  };
  const wait = jest.fn(() => {
    steps.push('ozon');
    return Promise.resolve();
  });
  const service = Object.assign(
    Object.create(OrderPhotoService.prototype) as OrderPhotoService,
    {
      logger: { warn: jest.fn(), log: jest.fn() },
      getOrderById: jest.fn().mockResolvedValue(order),
      approvalBlockers: jest.fn().mockResolvedValue([]),
      updateStatusOrder: jest.fn(() => {
        steps.push('status');
        return Promise.resolve({});
      }),
      tshirtPartnerTelegram: {
        sendOrder: jest.fn(() => {
          steps.push('telegram');
          return Promise.resolve();
        }),
      },
      prisma: {
        orderPhoto: {
          findUnique: jest
            .fn()
            .mockResolvedValueOnce({
              partnerSyncStatus: over.syncStatus ?? 'SENT',
              partnerSyncError: null,
            })
            .mockResolvedValue(null),
        },
      },
      orderEvents: { waitSentToProduction: wait },
    } as never,
  );
  return { service, steps, wait };
}

describe('отправка исполнителю собирает отправление Ozon', () => {
  it('сначала задание исполнителю, потом статус, потом Ozon', async () => {
    const { service, steps } = build({});
    await service.dispatchTshirtToPartner('o1', 'u1', 'ADMIN');
    expect(steps).toEqual(['telegram', 'status', 'ozon']);
  });

  it('статус уже «Передан в производство» — Ozon всё равно собираем', async () => {
    const { service, steps } = build({ status: 'SENT' });
    await service.dispatchTshirtToPartner('o1', 'u1', 'ADMIN');
    expect(steps).toEqual(['telegram', 'ozon']);
  });

  it('задание не ушло — в Ozon ничего не меняем', async () => {
    const { service, wait } = build({ syncStatus: 'FAILED' });
    await expect(
      service.dispatchTshirtToPartner('o1', 'u1', 'ADMIN'),
    ).rejects.toThrow();
    expect(wait).not.toHaveBeenCalled();
  });

  it('обычный заказ площадки не касается', async () => {
    const { service, wait } = build({ marketplace: false });
    await service.dispatchTshirtToPartner('o1', 'u1', 'ADMIN');
    expect(wait).not.toHaveBeenCalled();
  });
});
