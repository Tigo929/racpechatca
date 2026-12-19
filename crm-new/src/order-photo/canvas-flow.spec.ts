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
    const staged = Object.values(CANVAS_STAGE_STATUSES).flat();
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

  it('фильтр «На согласовании» находит и обращение, и новый заказ', () => {
    const { in: statuses } = statusWhere({
      productCategory: 'CANVAS',
      status: 'NEW',
    }) as { in: string[] };
    expect(statuses).toEqual(expect.arrayContaining(['LEAD', 'NEW']));
  });

  it('«Обращения» и другие товары отбираются как раньше', () => {
    expect(statusWhere({ productCategory: 'CANVAS', status: 'LEAD' })).toBe(
      'LEAD',
    );
    expect(statusWhere({ productCategory: 'PHOTO', status: 'NEW' })).toBe(
      'NEW',
    );
  });

  it('у подрядчика заказ уже не «до подрядчика»', () => {
    expect(beforeContractor('LEAD')).toBe(true);
    expect(beforeContractor('SENT')).toBe(false);
  });
});
