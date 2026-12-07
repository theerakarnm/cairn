// Bangkok time on every device, so a card's times read the same wherever the board is opened.
const bangkokFormat = new Intl.DateTimeFormat("th-TH", { timeZone: "Asia/Bangkok", dateStyle: "medium", timeStyle: "short" });

export function formatBangkokTime(epochMs: number) {
  return bangkokFormat.format(epochMs);
}

export function formatFinishedAt(epochMs: number) {
  return formatBangkokTime(epochMs);
}
