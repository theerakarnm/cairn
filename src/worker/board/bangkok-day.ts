const DAY_MS = 24 * 60 * 60 * 1000;
// Bangkok has no daylight saving, so a fixed offset is exact.
const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;

export type DayBounds = { start: number; end: number };

/** The Bangkok calendar day that holds `now`: `start` inclusive, `end` exclusive. Pure. */
export function bangkokDayBounds(now: number): DayBounds {
  const start = Math.floor((now + BANGKOK_OFFSET_MS) / DAY_MS) * DAY_MS - BANGKOK_OFFSET_MS;
  return { start, end: start + DAY_MS };
}

/** The last `days` Bangkok days, today included. Pure. */
export function bangkokLastDays(now: number, days: number): DayBounds {
  const today = bangkokDayBounds(now);
  return { start: today.start - (days - 1) * DAY_MS, end: today.end };
}
