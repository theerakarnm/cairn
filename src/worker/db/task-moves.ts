export const TASK_STATUSES = ["in_progress", "pr_open", "done", "cancelled"] as const;

export type TaskStatus = (typeof TASK_STATUSES)[number];

/** Each move: the statuses it may start from, and where it ends. */
export const TASK_MOVES = {
  open_pr: { from: ["in_progress"], to: "pr_open" },
  finish: { from: ["in_progress", "pr_open"], to: "done" },
  cancel: { from: ["in_progress", "pr_open"], to: "cancelled" },
} as const satisfies Record<string, { from: readonly TaskStatus[]; to: TaskStatus }>;

export type TaskMove = keyof typeof TASK_MOVES;

/** Done and cancelled tasks have left the board. */
export function isEnding(status: TaskStatus) {
  return status === "done" || status === "cancelled";
}
