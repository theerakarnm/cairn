export const TASK_STATUSES = ["in_progress", "pr_open", "done", "cancelled"] as const;

export type TaskStatus = (typeof TASK_STATUSES)[number];

// The table has no CHECK on kind, so a later kind needs no table rebuild; writers only use these.
export const TASK_EVENT_KINDS = ["created", "pr_opened", "pr_updated", "finished", "cancelled", "updated", "checklist_set", "checklist_ticked"] as const;

export type TaskEventKind = (typeof TASK_EVENT_KINDS)[number];

/** Each move: the statuses it may start from, where it ends, and the event it writes. */
export const TASK_MOVES = {
  open_pr: { from: ["in_progress"], to: "pr_open", event: "pr_opened" },
  finish: { from: ["in_progress", "pr_open"], to: "done", event: "finished" },
  cancel: { from: ["in_progress", "pr_open"], to: "cancelled", event: "cancelled" },
} as const satisfies Record<string, { from: readonly TaskStatus[]; to: TaskStatus; event: TaskEventKind }>;

export type TaskMove = keyof typeof TASK_MOVES;

/** Done and cancelled tasks have left the board. */
export function isEnding(status: TaskStatus) {
  return status === "done" || status === "cancelled";
}
