import { moscowDay, splitClientHistory } from './client-history-split';

const at = (iso: string) => ({ createdAt: new Date(iso) });

describe('splitClientHistory', () => {
  it('заявка через две минуты — не история, а «рядом» (20261212-093)', () => {
    const later = at('2026-12-12T05:58:39Z');
    const { earlier, nearby } = splitClientHistory(
      [later],
      new Date('2026-12-12T05:56:16Z'),
    );
    expect(earlier).toEqual([]);
    expect(nearby).toEqual([later]);
  });

  it('заказ того же дня, но раньше — тоже не история (20261212-094)', () => {
    const sameDay = at('2026-12-12T05:56:16Z');
    const { earlier, nearby } = splitClientHistory(
      [sameDay],
      new Date('2026-12-12T05:58:39Z'),
    );
    expect(earlier).toEqual([]);
    expect(nearby).toEqual([sameDay]);
  });

  it('заказ прошлого дня — история', () => {
    const past = at('2026-11-20T10:00:00Z');
    const future = at('2026-12-20T10:00:00Z');
    const { earlier, nearby } = splitClientHistory(
      [past, future],
      new Date('2026-12-12T05:56:16Z'),
    );
    expect(earlier).toEqual([past]);
    expect(nearby).toEqual([future]);
  });

  it('день считается по Москве: 23:30 МСК и 00:30 МСК — разные дни', () => {
    expect(moscowDay(new Date('2026-12-11T20:30:00Z'))).toBe('2026-12-11');
    expect(moscowDay(new Date('2026-12-11T21:30:00Z'))).toBe('2026-12-12');
    const lateEvening = at('2026-12-11T20:30:00Z');
    const { earlier } = splitClientHistory(
      [lateEvening],
      new Date('2026-12-11T21:30:00Z'),
    );
    expect(earlier).toEqual([lateEvening]);
  });
});
