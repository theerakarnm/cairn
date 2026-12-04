type ErrorLogLine = {
  level: "warn" | "error";
  requestId: string;
  code: string;
  /** The matched route pattern, e.g. "/api/push/subscribe". Never the raw path: it can hold ids and tokens. */
  route: string;
  method: string;
  status: number;
  /** Only a fixed string written for the log, e.g. a configuration error naming the setting. Never an error's own message. */
  detail?: string;
};

/**
 * One JSON line per error for Workers Logs.
 * Never put personal data here: no emails, board text, raw paths or query strings.
 */
export function logError(line: ErrorLogLine) {
  const output = line.level === "error" ? console.error : console.warn;
  output(JSON.stringify(line));
}
