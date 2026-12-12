// Bangkok time on every device, so a time reads the same wherever the board is opened.
const dateTimeFormat = new Intl.DateTimeFormat("th-TH", { timeZone: "Asia/Bangkok", dateStyle: "medium", timeStyle: "short" });

/** Any time on the board or the lanes page, in Bangkok time. */
export function formatFinishedAt(epochMs: number) {
  return dateTimeFormat.format(epochMs);
}

const timeFormat = new Intl.DateTimeFormat("th-TH", { timeZone: "Asia/Bangkok", timeStyle: "short" });

/** The clock time alone, in Bangkok time. */
export function formatClock(epochMs: number) {
  return timeFormat.format(epochMs);
}

export type Age = { unit: "now" | "minutes" | "hours" | "days"; count: number };

/** How long ago `epochMs` was, in the largest whole unit. A time in the future counts as now. */
export function formatAge(epochMs: number, nowMs: number): Age {
  const minutes = Math.floor((nowMs - epochMs) / 60_000);
  if (minutes < 1) return { unit: "now", count: 0 };
  if (minutes < 60) return { unit: "minutes", count: minutes };
  if (minutes < 60 * 24) return { unit: "hours", count: Math.floor(minutes / 60) };
  return { unit: "days", count: Math.floor(minutes / (60 * 24)) };
}
