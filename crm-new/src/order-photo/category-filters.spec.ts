import { canvasSizeSpellings, categoryFilterWhere } from './category-filters';

describe('фильтры своего направления в списке заказов', () => {
  it('без параметров — никаких условий', () => {
    expect(categoryFilterWhere({})).toEqual([]);
  });

  it('фото: срочность и формат ищутся по всем написаниям', () => {
    const and = categoryFilterWhere({ urgent: 'true', photoFormat: 'polaroid' });
    expect(and[0]).toEqual({ isUrgent: true });
    const words = JSON.stringify(and[1]);
    expect(words).toContain('палар');
    expect(words).toContain('polaroid');
  });

  it('футболки: «ждём ответа» — макет есть, подтверждённого нет', () => {
    expect(categoryFilterWhere({ mockup: 'waiting' })).toEqual([
      { approvals: { some: {} } },
      { approvals: { none: { status: 'APPROVED' } } },
    ]);
    expect(categoryFilterWhere({ mockup: 'none' })).toEqual([{ approvals: { none: {} } }]);
  });

  it('футболки: наша футболка — позиции есть и ни одна не заказчика', () => {
    expect(categoryFilterWhere({ clientItem: 'false' })).toEqual([
      { tshirtItems: { some: {} } },
      { tshirtItems: { none: { clientItem: true } } },
    ]);
  });

  it('холсты: размер во всех написаниях и опции', () => {
    expect(canvasSizeSpellings('50x70')).toEqual(['50x70', '50х70', '50×70']);
    const and = categoryFilterWhere({ canvasSize: '50x70', canvasVarnish: 'true', canvasFrame: 'true' });
    expect(and).toHaveLength(3);
    expect(and[1]).toEqual({ canvasItems: { some: { varnish: true } } });
    expect(and[2]).toEqual({ canvasItems: { some: { frame: true } } });
  });
});
