import type { DeliveryIgnoredReason } from "./db/github-deliveries";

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

type GithubDeliveryLogLine = {
  requestId: string;
  /** The X-GitHub-Delivery id, so a line can be matched to GitHub's delivery log. */
  deliveryId: string;
  outcome: "applied" | "ignored" | "duplicate" | "no_project";
  /** Set for ignored only: why the delivery wrote nothing. */
  reason?: DeliveryIgnoredReason;
  /** Set for no_project only: the repo with no project, so the owner can link it. */
  repo?: string;
};

/** One JSON line per GitHub delivery that reached the board code. Never the payload: it holds commit and PR text. */
export function logGithubDelivery(line: GithubDeliveryLogLine) {
  console.info(JSON.stringify({ level: "info", event: "github_delivery", ...line }));
}
