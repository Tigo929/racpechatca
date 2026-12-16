import {
  directAdDays,
  directAdMoment,
  spendWithVat,
  type AdSpendDayRow,
} from './direct-ad-cost';

const row = (
  day: string,
  spend: number,
  campaignId = '1',
  vatBasis = 'EXCLUDED',
): AdSpendDayRow => ({
  date: new Date(`${day}T00:00:00.000Z`),
  campaignId,
  spend,
  vatBasis,
});

describe('расход Директа в P&L', () => {
  it('Метрика без НДС → ×1,22; ручная выгрузка уже с НДС', () => {
    expect(spendWithVat(1000, 'EXCLUDED')).toBe(1220);
    expect(spendWithVat(1000, 'INCLUDED')).toBe(1000);
    expect(spendWithVat(1000, 'UNKNOWN')).toBe(1000);
  });

  it('складывает кампании дня, с НДС', () => {
    const days = directAdDays(
      [row('2026-11-02', 500, '1'), row('2026-11-02', 250, '2')],
      [],
    );
    expect(days).toEqual([
      { day: '2026-11-02', gross: 915, bonus: 0, cost: 915 },
    ]);
  });

  it('итог дня из ручной выгрузки не удваивает день с кампаниями', () => {
    const days = directAdDays(
      [row('2026-11-02', 500, '1'), row('2026-11-02', 610, '', 'INCLUDED')],
      [],
    );
    expect(days[0].gross).toBe(610);
    const onlyTotal = directAdDays(
      [row('2026-11-03', 700, '', 'INCLUDED')],
      [],
    );
    expect(onlyTotal[0].gross).toBe(700);
  });

  it('бонус покрывает расход по порядку, остаток — ваши деньги', () => {
    const bonus = [{ from: '2026-08-01', amount: 2000, note: 't' }];
    const days = directAdDays(
      [
        row('2026-09-02', 1000), // 1220 с НДС
        row('2026-09-01', 1000), // 1220 с НДС
        row('2026-09-03', 1000),
      ],
      bonus,
    );
    expect(days).toEqual([
      { day: '2026-09-01', gross: 1220, bonus: 1220, cost: 0 },
      { day: '2026-09-02', gross: 1220, bonus: 780, cost: 440 },
      { day: '2026-09-03', gross: 1220, bonus: 0, cost: 1220 },
    ]);
  });

  it('копейки дней не съедают рубль бонуса', () => {
    // 3 дня по 0,5 ₽ с НДС: поштучное округление дало бы 3 ₽ (или 0), нарастающее — 2.
    const days = directAdDays(
      [
        row('2026-09-01', 0.5, '1', 'INCLUDED'),
        row('2026-09-02', 0.5, '1', 'INCLUDED'),
        row('2026-09-03', 0.5, '1', 'INCLUDED'),
      ],
      [{ from: '2026-08-01', amount: 1.5, note: 't' }],
    );
    expect(days.reduce((s, d) => s + d.gross, 0)).toBe(2);
    expect(days.reduce((s, d) => s + d.bonus, 0)).toBe(2);
    expect(days.every((d) => d.cost === d.gross - d.bonus)).toBe(true);
  });

  it('бонус не тратится на расход до своей даты', () => {
    const days = directAdDays(
      [row('2026-09-01', 1000), row('2026-11-01', 1000)],
      [{ from: '2026-10-15', amount: 5000, note: 't' }],
    );
    expect(days.map((d) => d.bonus)).toEqual([0, 1220]);
  });

  it('день встаёт в отчёт полуднем — в свой день и по UTC, и по Москве', () => {
    const at = directAdMoment('2026-12-01');
    expect(at.toISOString()).toBe('2026-12-01T12:00:00.000Z');
    const mskMidnight = new Date('2026-11-30T21:00:00.000Z');
    expect(at >= mskMidnight).toBe(true);
    expect(at < new Date('2026-12-01T21:00:00.000Z')).toBe(true);
  });
});
