import { bulkAssignBlocker } from './bulk-assign';
import { buildBulkAssignmentMessages } from './bulk-assign-message';
import { BulkAssignService } from './bulk-assign.service';

const row = (over: Record<string, unknown> = {}) => ({
  numberOrder: 'N-1',
  productCategory: 'PHOTO',
  status: 'NEW',
  executorId: null as string | null,
  ...over,
});

describe('bulkAssignBlocker', () => {
  it('берёт фотозаказ без исполнителя', () => {
    expect(bulkAssignBlocker(row())).toBeNull();
    expect(bulkAssignBlocker(row({ status: 'SHIPMENT_CREATED' }))).toBeNull();
  });

  it('не берёт чужое, закрытое, обращения и не фото', () => {
    expect(bulkAssignBlocker(row({ executorId: 'u' }))).toMatch(/уже назначен/);
    for (const status of ['SENT', 'PAID', 'CANCELLED', 'LEAD']) {
      expect(bulkAssignBlocker(row({ status }))).not.toBeNull();
    }
    expect(bulkAssignBlocker(row({ productCategory: 'CANVAS' }))).toMatch(
      /фотопечати/,
    );
  });
});

describe('BulkAssignService', () => {
  function make(rows: Record<string, unknown>, isActive = true) {
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue({ isActive }) },
      orderPhoto: {
        findUnique: jest.fn(({ where }: { where: { id: string } }) =>
          Promise.resolve(rows[where.id] ?? null),
        ),
      },
    };
    const orders = {
      assignExecutor: jest.fn().mockResolvedValue({}),
      notifyAssigned: jest.fn().mockResolvedValue(undefined),
    };
    return {
      orders,
      service: new BulkAssignService(prisma as never, orders as never),
    };
  }

  it('назначает подходящие тем же assignExecutor и уведомляет один раз', async () => {
    const { service, orders } = make({
      a: row(),
      b: row({ executorId: 'other' }),
      c: row(),
    });
    const res = await service.assign(['a', 'b', 'c', 'a', 'нет'], 'ex', 'adm');

    expect(orders.assignExecutor).toHaveBeenCalledTimes(2);
    expect(orders.assignExecutor).toHaveBeenCalledWith(
      'a',
      { executorId: 'ex' },
      'adm',
      { notify: false },
    );
    expect(orders.notifyAssigned).toHaveBeenCalledTimes(1);
    expect(orders.notifyAssigned).toHaveBeenCalledWith(['a', 'c'], 'ex');
    expect(res).toMatchObject({ assigned: 2, failed: 2 });
  });

  it('отключённому исполнителю не назначает ничего', async () => {
    const { service, orders } = make({ a: row() }, false);
    await expect(service.assign(['a'], 'ex', 'adm')).rejects.toThrow(
      /отключён/,
    );
    expect(orders.assignExecutor).not.toHaveBeenCalled();
  });
});

describe('buildBulkAssignmentMessages', () => {
  const order = (n: number, note: string | null = null) => ({
    numberOrder: `20261216-${n}`,
    deadline: new Date('2026-12-18T12:00:00Z'),
    isUrgent: n === 1,
    note,
    lines: ['• Instax (Глянец) × 85 шт'],
  });

  it('собирает заказы в одно сообщение', () => {
    const [text, ...rest] = buildBulkAssignmentMessages(
      [order(1, 'a < b'), order(2)],
      '@leha',
    );
    expect(rest).toHaveLength(0);
    expect(text).toContain('@leha, вам назначены задачи: 2');
    expect(text).toContain('20261216-1</code> — до 18 декабря 🔥 СРОЧНО');
    expect(text).toContain('a &lt; b');
    expect(text).toContain('20261216-2');
  });

  it('длинную пачку делит и не теряет заказы', () => {
    const orders = Array.from({ length: 40 }, (_, i) =>
      order(i + 100, 'х'.repeat(500)),
    );
    const texts = buildBulkAssignmentMessages(orders, '');
    expect(texts.length).toBeGreaterThan(1);
    expect(texts.every((t) => t.length <= 4096)).toBe(true);
    for (const o of orders) expect(texts.join('')).toContain(o.numberOrder);
  });
});
