import { CanvasMonthPricingService, mskMonthBounds, mskMonthKey } from './canvas-month-pricing.service';

const item = (over: Record<string, unknown> = {}) => ({
  id: 'i1', sizeKey: '30x40', material: 'SYNTHETIC', quantity: 1, clientPrice: 940, contractorPrice: 752,
  varnish: false, varnishClientPrice: 0, varnishContractorPrice: 0, frame: false, frameClientPrice: 0, frameContractorPrice: 0,
  ...over,
});

function build(orders: number, items = [item()], passedAt = new Date('2027-01-05T10:00:00Z')) {
  const rows = Array.from({ length: orders }, (_, i) => ({
    id: `o${i}`, numberOrder: `N${i}`, createdAt: passedAt, statusHistory: [{ createdAt: passedAt }],
  }));
  const updates: unknown[] = [];
  const prisma = {
    orderPhoto: { findMany: jest.fn().mockResolvedValue(rows) },
    itemCanvas: {
      findMany: jest.fn().mockResolvedValue(items),
      update: jest.fn().mockImplementation((a: unknown) => { updates.push(a); return {}; }),
    },
    expenseOrder: { findFirst: jest.fn().mockResolvedValue(null), update: jest.fn() },
  };
  return { service: new CanvasMonthPricingService(prisma as never), updates };
}

describe('рубильник цены холстов на месяц', () => {
  it('месяц по Москве: 1 декабря 01:00 МСК — уже декабрь', () => {
    expect(mskMonthKey(new Date('2026-11-30T22:00:00Z'))).toBe('2026-12');
    expect(mskMonthBounds('2026-12').from.toISOString()).toBe('2026-11-30T21:00:00.000Z');
  });

  it('9 заказов — розница −20 %, цены не трогаем', async () => {
    const { service, updates } = build(9);
    const r = await service.recalcMonth('2027-01');
    expect(r.regime).toBe('RETAIL_MINUS_20');
    expect(updates).toHaveLength(0);
  });

  it('10 заказов — весь месяц по опту', async () => {
    const { service, updates } = build(10);
    const r = await service.recalcMonth('2027-01');
    expect(r.regime).toBe('WHOLESALE');
    expect(r.changedOrders).toBe(10);
    expect(updates[0]).toEqual(
      expect.objectContaining({ data: expect.objectContaining({ contractorPrice: 470, profitPosition: 470 }) }),
    );
  });

  it('декабрь 2026: 10 заказов, но подрядчик оставил розницу −20 % — опт откатывается', async () => {
    const { service, updates } = build(10, [item({ contractorPrice: 470 })], new Date('2026-12-05T10:00:00Z'));
    const r = await service.recalcMonth('2026-12');
    expect(r.regime).toBe('RETAIL_MINUS_20');
    expect(r.fixed).toBe(true);
    expect(r.changedOrders).toBe(10);
    expect(updates[0]).toEqual(
      expect.objectContaining({ data: expect.objectContaining({ contractorPrice: 752, profitPosition: 188 }) }),
    );
  });

  it('ноябрь и раньше не пересчитываются', async () => {
    const { service, updates } = build(12);
    await service.recalcMonth('2026-11');
    expect(updates).toHaveLength(0);
  });

  it('ручная цена (нестандартный размер) не меняется', async () => {
    const { service, updates } = build(10, [item({ sizeKey: null, material: null, contractorPrice: 999 })]);
    await service.recalcMonth('2027-01');
    expect(updates).toHaveLength(0);
  });
});
