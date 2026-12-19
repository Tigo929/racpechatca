import { OzonShipmentService } from './ozon-shipment.service';

/** Выбор пункта сдачи в карточке: что пишем в заказ и что видно на экране. */
function setup(over: Record<string, unknown> = {}) {
  const order: Record<string, unknown> = {
    id: 'o1',
    productCategory: 'PHOTO',
    ozonDropoff: null,
    ozonShipment: null,
    ...over,
  };
  const update = jest.fn(({ data }: { data: Record<string, unknown> }) =>
    Promise.resolve(Object.assign(order, data)),
  );
  const prisma = {
    orderPhoto: { findUnique: jest.fn(() => Promise.resolve(order)), update },
  };
  const service = new OzonShipmentService(
    prisma as never,
    { configured: true } as never,
    {} as never,
  );
  return { service, update };
}

describe('пункт сдачи посылки Ozon', () => {
  it('по умолчанию футболки — Первомайская, фото — Сиреневый', async () => {
    const photo = await setup().service.view('o1');
    expect(photo.dropoff).toBe('SIRENEVY');
    expect(photo.dropoffOptions.map((o) => [o.code, o.isDefault])).toEqual([
      ['PERVOMAYSKAYA', false],
      ['SIRENEVY', true],
    ]);
    const tshirt = await setup({ productCategory: 'TSHIRT' }).service.view(
      'o1',
    );
    expect(tshirt.dropoffAddress).toBe('Верхняя Первомайская улица, 47');
  });

  it('фото можно сдать на Первомайской и вернуть обратно', async () => {
    const { service, update } = setup();
    const moved = await service.setDelivery('o1', { dropoff: 'PERVOMAYSKAYA' });
    expect(moved.dropoffAddress).toBe('Верхняя Первомайская улица, 47');
    const back = await service.setDelivery('o1', { dropoff: 'SIRENEVY' });
    expect(back.dropoff).toBe('SIRENEVY');
    expect(update).toHaveBeenLastCalledWith({
      where: { id: 'o1' },
      data: { ozonDropoff: null },
    });
  });

  it('отправление создано — пункт из этикетки, сменить нельзя', async () => {
    const { service, update } = setup({
      ozonDropoff: 'PERVOMAYSKAYA',
      ozonShipment: {
        status: 'APPROVED',
        postingNumber: '1-1',
        dropoffAddress: 'Сиреневый бульвар, 4/1',
      },
    });
    const view = await service.view('o1');
    expect(view.dropoffAddress).toBe('Сиреневый бульвар, 4/1');
    expect(view.dropoffOptions).toEqual([]);
    await expect(
      service.setDelivery('o1', { dropoff: 'SIRENEVY' }),
    ).rejects.toThrow('Этикетка уже выписана');
    expect(update).not.toHaveBeenCalled();
  });

  it('отменили или Ozon не принял — пункт снова можно выбрать', async () => {
    for (const ozonShipment of [
      { status: 'CANCELLED', postingNumber: '1-1' },
      { status: 'CREATED', postingNumber: null },
    ]) {
      const view = await setup({ ozonShipment }).service.view('o1');
      expect(view.dropoffOptions).toHaveLength(2);
    }
  });
});
