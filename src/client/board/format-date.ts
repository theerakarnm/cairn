// Bangkok time on every device, so a finish time reads the same wherever the board is opened.
const finishedFormat = new Intl.DateTimeFormat("th-TH", { timeZone: "Asia/Bangkok", dateStyle: "medium", timeStyle: "short" });

export function formatFinishedAt(epochMs: number) {
  return finishedFormat.format(epochMs);
}
