import type { LaneRows } from "../db/board";
import type { LaneState } from "../db/lane-states";

type LaneRow = LaneRows["lanes"][number];
type RunnerRow = NonNullable<LaneRows["runner"]>;

export const STALE_AFTER_MS = 24 * 60 * 60 * 1000;

const NOTE_LINE_MAX = 200;

type Identity = { laneId: string; laneName: string; projectName: string; repo: string | null };

export type Banner =
  | { kind: "free" }
  | { kind: "blocked"; resumeAfter: number }
  | { kind: "running"; laneName: string; projectName: string; repo: string | null; worktreePath: string | null; leaseExpiresAt: number };

export type PausedLane = Identity & { lastCheckpointAt: number | null; firstNoteLine: string | null; resumeAfter: number | null };
export type DeletableLane = Identity & { worktreePath: string; outcome: "merged" | "dropped"; closedAt: number };
export type StaleLane = Identity & {
  worktreePath: string | null;
  state: LaneState | null;
  reason: "run_expired" | "unpushed_old";
  lastCheckpointAt: number | null;
  unpushedCommits: number | null;
};

export type LanesPage = { banner: Banner; paused: PausedLane[]; deletable: DeletableLane[]; stale: StaleLane[] };

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function identity(lane: LaneRow): Identity {
  return { laneId: lane.id, laneName: lane.name, projectName: lane.projectName, repo: lane.repo };
}

function stateTime(lane: LaneRow) {
  if (lane.stateAt === null) throw new Error(`Lane data is inconsistent: lane ${lane.id} has a state but no state time`);
  return lane.stateAt;
}

/** A lease only counts while it has not run out. */
function holdsLease(runner: RunnerRow | null, laneId: string, now: number) {
  return runner !== null && runner.laneId === laneId && runner.leaseExpiresAt !== null && runner.leaseExpiresAt > now;
}

function futureBlock(runner: RunnerRow | null, now: number) {
  return runner?.blockedUntil != null && runner.blockedUntil > now ? runner.blockedUntil : null;
}

function banner(rows: LaneRows, now: number): Banner {
  const resumeAfter = futureBlock(rows.runner, now);
  if (resumeAfter !== null) return { kind: "blocked", resumeAfter };
  const { runner } = rows;
  if (runner?.laneId == null || runner.leaseExpiresAt === null || runner.leaseExpiresAt <= now) return { kind: "free" };
  const holder = rows.lanes.find((lane) => lane.id === runner.laneId);
  if (!holder) throw new Error("Lane data is inconsistent: the lane holding the run lock is missing");
  return { kind: "running", laneName: holder.name, projectName: holder.projectName, repo: holder.repo, worktreePath: holder.worktreePath, leaseExpiresAt: runner.leaseExpiresAt };
}

function firstNoteLine(notes: string | null) {
  const line = notes?.split("\n").map((text) => text.trim()).find((text) => text !== "");
  return line === undefined ? null : line.slice(0, NOTE_LINE_MAX);
}

function paused(rows: LaneRows, now: number): PausedLane[] {
  const resumeAfter = futureBlock(rows.runner, now);
  return rows.lanes
    .filter((lane) => lane.state === "paused_usage_limit")
    .sort((a, b) => stateTime(b) - stateTime(a) || compareText(a.id, b.id))
    .map((lane) => ({ ...identity(lane), lastCheckpointAt: lane.lastWipAt, firstNoteLine: firstNoteLine(lane.notes), resumeAfter }));
}

function deletable(rows: LaneRows, now: number): DeletableLane[] {
  const closed: DeletableLane[] = [];
  for (const lane of rows.lanes) {
    if (lane.state !== "merged" && lane.state !== "dropped") continue;
    // A missing count is not a zero count.
    if (lane.dirtyFiles !== 0 || lane.unpushedCommits !== 0 || lane.worktreePath === null) continue;
    if (holdsLease(rows.runner, lane.id, now)) continue;
    closed.push({ ...identity(lane), worktreePath: lane.worktreePath, outcome: lane.state, closedAt: stateTime(lane) });
  }
  return closed.sort((a, b) => b.closedAt - a.closedAt || compareText(a.laneId, b.laneId));
}

function staleReason(lane: LaneRow, rows: LaneRows, now: number): StaleLane["reason"] | null {
  if (lane.state === "running") return holdsLease(rows.runner, lane.id, now) ? null : "run_expired";
  const waiting = lane.state === "idle" || lane.state === "paused_usage_limit";
  if (!waiting || lane.unpushedCommits === null || lane.unpushedCommits <= 0) return null;
  return lane.lastWipAt === null || now - lane.lastWipAt >= STALE_AFTER_MS ? "unpushed_old" : null;
}

function stale(rows: LaneRows, now: number): StaleLane[] {
  const found: (StaleLane & { sortAt: number })[] = [];
  for (const lane of rows.lanes) {
    const reason = staleReason(lane, rows, now);
    if (reason === null) continue;
    const item = { ...identity(lane), worktreePath: lane.worktreePath, state: lane.state, reason, lastCheckpointAt: lane.lastWipAt, unpushedCommits: lane.unpushedCommits };
    found.push({ ...item, sortAt: lane.lastWipAt ?? stateTime(lane) });
  }
  return found.sort((a, b) => a.sortAt - b.sortAt || compareText(a.laneId, b.laneId)).map(({ sortAt: _sortAt, ...item }) => item);
}

/** Turns the stored lane rows into the lanes page. Pure: the caller gives the clock. */
export function shapeLanes(rows: LaneRows, now: number): LanesPage {
  return { banner: banner(rows, now), paused: paused(rows, now), deletable: deletable(rows, now), stale: stale(rows, now) };
}
