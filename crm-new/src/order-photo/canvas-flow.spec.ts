import { EnumStatus } from 'src/generated/prisma/enums';
import { beforeContractor, CANVAS_STAGE_STATUSES } from './canvas-flow';
import { OrderPhotoService } from './order-photo.service';

const statusWhere = (query: Record<string, unknown>): unknown => {
  const proto = OrderPhotoService.prototype as unknown as {
    buildOrdersWhere: (
      q: unknown,
      userId: string,
      role: string,
      options: { applyListStatusDefaults: boolean },
    ) => { status?: unknown };
  };
  return proto.buildOrdersWhere(query, 'user-1', 'ADMIN', {
    applyListStatusDefaults: true,
  }).status;
};

describe('этапы холста', () => {
  it('каждый рабочий статус попадает ровно в один этап', () => {
    const closed: EnumStatus[] = ['PAID', 'COMPLETED', 'CANCELLED', 'PROBLEM'];
    const staged = [
      'LEAD',
      'APPROVAL_SENT',
      ...Object.values(CANVAS_STAGE_STATUSES).flat(),
    ];
    expect([...staged].sort()).toEqual(
      Object.values(EnumStatus)
        .filter((s) => !closed.includes(s))
        .sort(),
    );
  });

  it('список холстов показывает обращения и заказы у подрядчика', () => {
    expect(statusWhere({ productCategory: 'CANVAS' })).toEqual({
      notIn: ['PAID'],
    });
  });

  it('«Обратился», «Новый» и «На согласовании» отбираются порознь', () => {
    const { in: fresh } = statusWhere({
      productCategory: 'CANVAS',
      status: 'NEW',
    }) as { in: string[] };
    expect(fresh).toContain('NEW');
    expect(fresh).not.toContain('LEAD');
    expect(fresh).not.toContain('APPROVAL_SENT');
    for (const status of ['LEAD', 'APPROVAL_SENT'])
      expect(statusWhere({ productCategory: 'CANVAS', status })).toBe(status);
  });

  it('другие товары отбираются как раньше', () => {
    expect(statusWhere({ productCategory: 'PHOTO', status: 'NEW' })).toBe(
      'NEW',
    );
  });

  it('у подрядчика заказ уже не «до подрядчика»', () => {
    for (const status of ['LEAD', 'NEW', 'APPROVAL_SENT'])
      expect(beforeContractor(status)).toBe(true);
    expect(beforeContractor('SENT')).toBe(false);
  });
});
