import {
  addDays,
  isoToUtcDate,
  type IsoDate,
} from '../../metrika/analytics/metrika-dates';

/** Понедельник недели, в которую попадает день (неделя Директа — пн–вс). */
export function mondayOf(day: IsoDate): IsoDate {
  const dow = (isoToUtcDate(day).getUTCDay() + 6) % 7;
  return addDays(day, -dow);
}

export interface WeekRange {
  from: IsoDate;
  to: IsoDate;
  /** false — неделя ещё идёт, `to` стоит на последнем дне с данными. */
  complete: boolean;
}

/** Последние `count` недель пн–вс, включая неделю дня `until`; старые первыми. */
export function lastWeeks(until: IsoDate, count: number): WeekRange[] {
  const last = mondayOf(until);
  return Array.from({ length: count }, (_, i) => {
    const from = addDays(last, -7 * (count - 1 - i));
    const sunday = addDays(from, 6);
    return sunday <= until
      ? { from, to: sunday, complete: true }
      : { from, to: until, complete: false };
  });
}
