import { lastWeeks, mondayOf } from './ad-weekly';

describe('недели для сводки по рекламе', () => {
  it('понедельник недели: и для понедельника, и для воскресенья', () => {
    expect(mondayOf('2026-12-14')).toBe('2026-12-14');
    expect(mondayOf('2026-12-16')).toBe('2026-12-14');
    expect(mondayOf('2026-12-20')).toBe('2026-12-14');
    expect(mondayOf('2027-01-01')).toBe('2026-12-28');
  });

  it('текущая неделя обрезана последним днём и помечена неполной', () => {
    expect(lastWeeks('2026-12-16', 2)).toEqual([
      { from: '2026-12-07', to: '2026-12-13', complete: true },
      { from: '2026-12-14', to: '2026-12-16', complete: false },
    ]);
  });

  it('воскресенье закрывает неделю', () => {
    expect(lastWeeks('2026-12-20', 1)).toEqual([
      { from: '2026-12-14', to: '2026-12-20', complete: true },
    ]);
  });
});
