import { OzonShipmentService } from './ozon-shipment.service';
import { OzonShipmentSyncService } from './ozon-shipment-sync.service';

/**
 * Отмена отправления: Ozon отвечает {} сразу, а статус меняет позже.
 * `answers` — что он скажет на каждый следующий вопрос о статусе.
 */
function setup(
  answers: string[],
  over: Record<string, unknown> = {},
  refuse?: string,
) {
  const shipment: Record<string, unknown> = {
    id: 's1',
    orderId: 'o1',
    status: 'APPROVED',
    ozonStatus: 'ready_for_shipping',
    postingNumber: 'OLD-1',
    lastError: null,
    cancelRequestedAt: null,
    ...over,
  };
  const order = {
    id: 'o1',
    numberOrder: '20261224-337',
    productCategory: 'PHOTO',
    status: 'SHIPMENT_CREATED',
    ozonDropoff: null,
    ozonShipment: shipment,
  };
  const updateMany = jest.fn(
    ({
      where,
      data,
    }: {
      where: { postingNumber?: string; cancelRequestedAt?: unknown };
      data: Record<string, unknown>;
    }) => {
      const hit =
        (!where.postingNumber ||
          where.postingNumber === shipment.postingNumber) &&
        (!where.cancelRequestedAt || shipment.cancelRequestedAt !== null);
      if (hit) Object.assign(shipment, data);
      return Promise.resolve({ count: hit ? 1 : 0 });
    },
  );
  const prisma = {
    orderPhoto: { findUnique: jest.fn(() => Promise.resolve(order)) },
    ozonShipment: {
      // Копия, как из базы: прочитанное раньше не меняется само.
      findUnique: jest.fn(() => Promise.resolve({ ...shipment })),
      update: jest.fn(({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve(Object.assign(shipment, data)),
      ),
      updateMany,
    },
  };
  const post = jest.fn((path: string) => {
    if (path === '/v1/posting/cancel') {
      return refuse ? Promise.reject(new Error(refuse)) : Promise.resolve({});
    }
    const status = answers.length > 1 ? answers.shift() : answers[0];
    return Promise.resolve({
      postings: [{ posting_number: shipment.postingNumber, status }],
    });
  });
  const service = new OzonShipmentService(
    prisma as never,
    { configured: true, post } as never,
    {} as never,
  );
  (service as unknown as { cancelWaitsMs: number[] }).cancelWaitsMs = [0, 0, 0];
  const sendToOwner = jest.fn().mockResolvedValue(true);
  const syncer = new OzonShipmentSyncService(
    prisma as never,
    { configured: true } as never,
    service,
    {} as never,
    { sendToOwner } as never,
  );
  const cancels = () =>
    post.mock.calls.filter(([path]) => path === '/v1/posting/cancel').length;
  return { service, syncer, shipment, cancels, sendToOwner };
}

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);

describe('отмена отправления Ozon', () => {
  it('Ozon отменил не с первой проверки — ждём и показываем «отменено»', async () => {
    const { service, shipment } = setup([
      'ready_for_shipping',
      'ready_for_shipping',
      'canceled',
    ]);
    const view = await service.cancel('o1');
    expect(view.shipment).toMatchObject({
      status: 'CANCELLED',
      cancelling: false,
      lastError: null,
    });
    expect(shipment.cancelledAt).toBeInstanceOf(Date);
  });

  it('пока не подтвердил — «отменяется»: без ошибки, этикетки и нового отправления', async () => {
    const { service } = setup(['ready_for_shipping']);
    const view = await service.cancel('o1');
    expect(view.shipment).toMatchObject({
      status: 'APPROVED',
      cancelling: true,
      lastError: null,
    });
    await expect(service.label('o1')).rejects.toThrow('отменяется');
  });

  it('проверка в фоне повторяет потерянную отмену и видит итог', async () => {
    const { syncer, shipment, cancels } = setup(
      ['ready_for_shipping', 'canceled'],
      { cancelRequestedAt: minutesAgo(1) },
    );
    expect(await syncer.checkCancel('o1')).toBe(true);
    expect(cancels()).toBe(1);
    expect(await syncer.checkCancel('o1')).toBe(false);
    expect(cancels()).toBe(1);
    expect(shipment.status).toBe('CANCELLED');
  });

  it('срок вышел — владельцу сообщение один раз, посылку можно отменить снова', async () => {
    const { syncer, shipment, sendToOwner } = setup(['ready_for_shipping'], {
      cancelRequestedAt: minutesAgo(4),
    });
    await syncer.syncOne('o1');
    await syncer.syncOne('o1');
    expect(sendToOwner).toHaveBeenCalledTimes(1);
    expect(sendToOwner.mock.calls[0]).toEqual([
      expect.stringContaining('20261224-337'),
    ]);
    expect(shipment.cancelRequestedAt).toBeNull();
    expect(shipment.lastError).toContain('Не сдавайте посылку');
  });

  it('отменили позже — прежнее предупреждение убирается', async () => {
    const { syncer, shipment } = setup(['canceled'], {
      lastError: 'Ozon не отменил отправление.',
    });
    await syncer.syncOne('o1');
    expect(shipment).toMatchObject({ status: 'CANCELLED', lastError: null });
  });

  it('новое отправление взамен: повтор отмены его не трогает', async () => {
    const { service, cancels } = setup(['ready_for_shipping'], {
      postingNumber: 'NEW-2',
    });
    await service.repeatCancel('o1');
    expect(cancels()).toBe(0);
  });

  it('Ozon отказал, потому что уже отменено, — это не ошибка', async () => {
    const { service } = setup(['canceled'], {}, 'Невозможно отменить');
    const view = await service.cancel('o1');
    expect(view.shipment?.status).toBe('CANCELLED');
  });

  it('Ozon отказал и не отменил — ошибка, ждать нечего', async () => {
    const { service, shipment } = setup(
      ['ready_for_shipping'],
      {},
      'Невозможно отменить',
    );
    await expect(service.cancel('o1')).rejects.toThrow();
    expect(shipment.cancelRequestedAt).toBeNull();
  });
});
