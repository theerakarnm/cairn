export const LANE_STATES = ["new", "running", "paused_usage_limit", "idle", "merged", "dropped"] as const;

export type LaneState = (typeof LANE_STATES)[number];
