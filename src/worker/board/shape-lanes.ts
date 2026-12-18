import type { LaneRows } from "../db/board";
import type { LaneState, RunEndReason } from "../db/lane-states";

type LaneRow = LaneRows["lanes"][number];
type RunnerRow = NonNullable<LaneRows["runner"]>;
type RunRow = LaneRows["runLog"][number];

/** What the stale rule reads of a lane and of the run lock. `lastRunStartedAt` is the start of the lane's latest run, open or ended. */
export type StaleLaneFacts = {
  id: string;
  state: LaneState | null;
  stateAt: number | null;
  lastRunStartedAt: number | null;
  lastWipAt: number | null;
  unpushedCommits: number | null;
};
export type LeaseFacts = { laneId: string | null; leaseExpiresAt: number | null };

export const STALE_AFTER_MS = 24 * 60 * 60 * 1000;

const NOTE_LINE_MAX = 200;

type Identity = { laneId: string; laneName: string; projectName: string; repo: string | null };

export type Banner =
  | { kind: "free" }
  | { kind: "blocked"; resumeAfter: number }
  | {
      kind: "running";
      laneName: string;
      projectName: string;
      repo: string | null;
      worktreePath: string | null;
      leaseExpiresAt: number;
      /** From the holder lane's open run row; null when it has none. */
      model: string | null;
      startedAt: number | null;
    };

export type PausedLane = Identity & { lastCheckpointAt: number | null; firstNoteLine: string | null; resumeAfter: number | null };
export type DeletableLane = Identity & { worktreePath: string; outcome: "merged" | "dropped"; closedAt: number };
export type StaleLane = Identity & {
  worktreePath: string | null;
  state: LaneState | null;
  reason: "run_expired" | "unpushed_old";
  lastCheckpointAt: number | null;
  unpushedCommits: number | null;
};

/** An open run is "running" while the lock holds a live lease for its lane, else "stale": it never ended, so it has no duration. */
export type RunLogEntry = {
  id: string;
  laneId: string;
  laneName: string;
  projectName: string;
  startedAt: number;
  endedAt: number | null;
  reason: RunEndReason | null;
  status: "running" | "stale" | "ended";
  model: string | null;
  attempt: number | null;
};

export type LanesPage = { banner: Banner; paused: PausedLane[]; deletable: DeletableLane[]; stale: StaleLane[]; runLog: RunLogEntry[] };

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The repo a lane shows is its project's own, else the one the lane stores. */
function identity(lane: LaneRow): Identity {
  return { laneId: lane.id, laneName: lane.name, projectName: lane.projectName, repo: lane.projectRepo ?? lane.repo };
}

function stateTime(lane: LaneRow) {
  if (lane.stateAt === null) throw new Error(`Lane data is inconsistent: lane ${lane.id} has a state but no state time`);
  return lane.stateAt;
}

/** A lease only counts while it has not run out. */
function holdsLease(runner: LeaseFacts | null, laneId: string, now: number) {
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
  const run = rows.runLog.find((entry) => entry.laneId === holder.id && entry.endedAt === null);
  return {
    kind: "running",
    laneName: holder.name,
    projectName: holder.projectName,
    repo: identity(holder).repo,
    worktreePath: holder.worktreePath,
    leaseExpiresAt: runner.leaseExpiresAt,
    model: run?.model ?? null,
    startedAt: run?.startedAt ?? null,
  };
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

/**
 * A claim sets a lane running and opens its run at the same instant. The GitHub webhook sets a lane running with no run,
 * so a lane whose latest run started before its state changed, or that has no run, was not started by a claim.
 */
function isClaimedRun(lane: StaleLaneFacts) {
  return lane.lastRunStartedAt !== null && (lane.stateAt === null || lane.lastRunStartedAt >= lane.stateAt);
}

function staleReason(lane: StaleLaneFacts, runner: LeaseFacts | null, now: number): StaleLane["reason"] | null {
  // Only a claimed run has a lease that can run out.
  if (lane.state === "running") return holdsLease(runner, lane.id, now) || !isClaimedRun(lane) ? null : "run_expired";
  const waiting = lane.state === "idle" || lane.state === "paused_usage_limit";
  if (!waiting || lane.unpushedCommits === null || lane.unpushedCommits <= 0) return null;
  return lane.lastWipAt === null || now - lane.lastWipAt >= STALE_AFTER_MS ? "unpushed_old" : null;
}

/** The one stale rule every page uses: a claimed run whose lease is gone, or a waiting lane with unpushed commits a day old. Pure. */
export function isStale(lane: StaleLaneFacts, runner: LeaseFacts | null, now: number) {
  return staleReason(lane, runner, now) !== null;
}

function stale(rows: LaneRows, now: number): StaleLane[] {
  const found: (StaleLane & { sortAt: number })[] = [];
  for (const lane of rows.lanes) {
    const reason = staleReason(lane, rows.runner, now);
    if (reason === null) continue;
    const item = { ...identity(lane), worktreePath: lane.worktreePath, state: lane.state, reason, lastCheckpointAt: lane.lastWipAt, unpushedCommits: lane.unpushedCommits };
    found.push({ ...item, sortAt: lane.lastWipAt ?? stateTime(lane) });
  }
  return found.sort((a, b) => a.sortAt - b.sortAt || compareText(a.laneId, b.laneId)).map(({ sortAt: _sortAt, ...item }) => item);
}

function runStatus(run: RunRow, runner: RunnerRow | null, now: number): RunLogEntry["status"] {
  if (run.endedAt !== null) return "ended";
  return holdsLease(runner, run.laneId, now) ? "running" : "stale";
}

/** The runs the reader found for today, newest start first, ties by id. */
function runLog(rows: LaneRows, now: number): RunLogEntry[] {
  return [...rows.runLog]
    .sort((a, b) => b.startedAt - a.startedAt || compareText(b.id, a.id))
    .map((run) => ({
      id: run.id,
      laneId: run.laneId,
      laneName: run.laneName,
      projectName: run.projectName,
      startedAt: run.startedAt,
      endedAt: run.endedAt,
      reason: run.endReason,
      status: runStatus(run, rows.runner, now),
      model: run.model,
      attempt: run.attempt,
    }));
}

/** Turns the stored lane rows into the lanes page. Pure: the caller gives the clock. */
export function shapeLanes(rows: LaneRows, now: number): LanesPage {
  return { banner: banner(rows, now), paused: paused(rows, now), deletable: deletable(rows, now), stale: stale(rows, now), runLog: runLog(rows, now) };
}
