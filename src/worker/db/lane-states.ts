export const LANE_STATES = ["new", "running", "paused_usage_limit", "idle", "merged", "dropped"] as const;

export type LaneState = (typeof LANE_STATES)[number];

/** How a lane run ended. `superseded`: a later claim took the lock while this run was still open. */
export const RUN_END_REASONS = ["ended", "paused_usage_limit", "merged", "dropped", "superseded"] as const;

export type RunEndReason = (typeof RUN_END_REASONS)[number];
