import { and, eq, isNull, max, type SQL, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import type { Db } from "./client";
import type { LaneState, RunEndReason } from "./lane-states";
import { laneRunLog, lanes, runner } from "./schema";
import { inScope, type Scope } from "./scope";

const LEASE_MS = 30 * 60 * 1000;

/**
 * A column for a select from lanes: when the lane's latest run started, open or ended, or null when it never ran.
 * The stale rule reads it. A subquery builder, because a raw `sql` column in a select list is not table-qualified.
 */
export function lastRunStartedAt(db: Db) {
  return sql<number | null>`(${db.select({ startedAt: max(laneRunLog.startedAt) }).from(laneRunLog).where(eq(laneRunLog.laneId, lanes.id))})`;
}

/** A refusal shared by the run tools: every one of them answers not_found the same way for an out-of-scope lane. */
export type LaneRefusal =
  | { outcome: "not_found" }
  | { outcome: "lane_unidentified" }
  | { outcome: "lane_closed" }
  | { outcome: "paused_usage_limit"; resumeAfter: number }
  | { outcome: "runner_busy"; laneId: string | null; worktreePath: string | null; holder: string | null };

type LaneFacts = {
  id: string;
  slug: string | null;
  repo: string | null;
  branch: string | null;
  worktreePath: string | null;
  state: LaneState | null;
  notes: string | null;
  lastWipSha: string | null;
  lastWipAt: number | null;
  dirtyFiles: number | null;
  unpushedCommits: number | null;
  worktreeDeletedAt: number | null;
};

const LANE_FACTS = {
  id: lanes.id,
  slug: lanes.slug,
  repo: lanes.repo,
  branch: lanes.branch,
  worktreePath: lanes.worktreePath,
  state: lanes.state,
  notes: lanes.notes,
  lastWipSha: lanes.lastWipSha,
  lastWipAt: lanes.lastWipAt,
  dirtyFiles: lanes.dirtyFiles,
  unpushedCommits: lanes.unpushedCommits,
  worktreeDeletedAt: lanes.worktreeDeletedAt,
};

function findLane(db: Db, scope: Scope, laneId: string): Promise<LaneFacts | null> {
  return db
    .select(LANE_FACTS)
    .from(lanes)
    .where(and(eq(lanes.id, laneId), inScope(scope, lanes.projectId)))
    .then(([lane]) => lane ?? null);
}

function isClosed(state: LaneState | null) {
  return state === "merged" || state === "dropped";
}

/** The refusals every run tool shares. A lane created before slugs existed has no path to resume. */
function refuse(lane: LaneFacts): LaneRefusal | null {
  if (lane.slug === null || lane.repo === null) return { outcome: "lane_unidentified" };
  if (isClosed(lane.state)) return { outcome: "lane_closed" };
  return null;
}

export type ClaimLaneResult =
  | {
      outcome: "claimed";
      worktreePath: string | null;
      branch: string | null;
      notes: string | null;
      lastWipSha: string | null;
      previousState: LaneState | null;
      worktreeExpected: boolean;
    }
  | LaneRefusal;

type ClaimInput = { laneId: string; model: string; effort: string };

/** Takes the one machine-wide lock and marks the lane running in one batch, so both move or neither does. */
export async function claimLane(db: Db, scope: Scope, holder: string, now: number, input: ClaimInput): Promise<ClaimLaneResult> {
  const lane = await findLane(db, scope, input.laneId);
  if (!lane) return { outcome: "not_found" };
  const refusal = refuse(lane);
  if (refusal) return refusal;

  // The claim's pre-state: the runner upsert below will take the lock and the lane is not closed. The log writes run before
  // the upsert, so they read exactly what the upsert's own condition reads.
  const claimable = sql`(NOT EXISTS (SELECT 1 FROM ${runner} WHERE ${runner.id} = 1)
      OR EXISTS (SELECT 1 FROM ${runner} WHERE ${runner.id} = 1
        AND (${runner.laneId} IS NULL OR ${runner.leaseExpiresAt} <= ${now} OR ${runner.laneId} = ${lane.id})
        AND (${runner.blockedUntil} IS NULL OR ${runner.blockedUntil} <= ${now})))
    AND EXISTS (SELECT 1 FROM ${lanes} WHERE ${lanes.id} = ${lane.id} AND ${lanes.state} NOT IN ('merged', 'dropped'))`;

  const [, , taken, updated] = await db.batch([
    db
      .update(laneRunLog)
      .set({ endedAt: now, endReason: "superseded" })
      .where(and(isNull(laneRunLog.endedAt), claimable)),
    db.insert(laneRunLog).select(
      db
        .select({
          id: sql`${uuidv7()}`.as("id"),
          laneId: lanes.id,
          startedAt: sql`${now}`.as("started_at"),
          endedAt: sql`NULL`.as("ended_at"),
          endReason: sql`NULL`.as("end_reason"),
          model: sql`${input.model}`.as("model"),
          // The lane update below has not run yet, so this is the attempt it is about to count.
          attempt: sql`COALESCE(${lanes.attempts}, 0) + 1`.as("attempt"),
        })
        .from(lanes)
        .where(and(eq(lanes.id, lane.id), claimable)),
    ),
    db
      .insert(runner)
      .values({ id: 1, laneId: lane.id, holder, leaseExpiresAt: now + LEASE_MS })
      .onConflictDoUpdate({
        target: runner.id,
        set: { laneId: lane.id, holder, leaseExpiresAt: now + LEASE_MS },
        setWhere: sql`(${runner.laneId} IS NULL OR ${runner.leaseExpiresAt} <= ${now} OR ${runner.laneId} = ${lane.id})
          AND (${runner.blockedUntil} IS NULL OR ${runner.blockedUntil} <= ${now})`,
      })
      .returning({ id: runner.id }),
    db
      .update(lanes)
      .set({
        state: "running",
        stateAt: now,
        attempts: sql`COALESCE(${lanes.attempts}, 0) + 1`,
        model: input.model,
        effort: input.effort,
      })
      .where(
        and(
          eq(lanes.id, lane.id),
          sql`${lanes.state} NOT IN ('merged', 'dropped')`,
          sql`EXISTS (SELECT 1 FROM ${runner} WHERE ${runner.id} = 1 AND ${runner.laneId} = ${lane.id}
            AND (${runner.blockedUntil} IS NULL OR ${runner.blockedUntil} <= ${now}))`,
        ),
      )
      .returning({ id: lanes.id }),
  ]);

  if (taken.length === 0) return busy(db, now);
  if (updated.length === 0) {
    // Only a closed lane gets here, and `claimable` refused the same closed state, so no log row was opened or closed.
    await releaseLock(db, lane.id);
    return { outcome: "lane_closed" };
  }
  return {
    outcome: "claimed",
    worktreePath: lane.worktreePath,
    branch: lane.branch,
    notes: lane.notes,
    lastWipSha: lane.lastWipSha,
    previousState: lane.state,
    worktreeExpected: lane.lastWipAt !== null,
  };
}

/** One read tells a usage block from a lock another lane holds. */
async function busy(db: Db, now: number): Promise<LaneRefusal> {
  const [occupied] = await db
    .select({ laneId: runner.laneId, holder: runner.holder, blockedUntil: runner.blockedUntil, worktreePath: lanes.worktreePath })
    .from(runner)
    .leftJoin(lanes, eq(lanes.id, runner.laneId))
    .where(eq(runner.id, 1));
  if (!occupied) return { outcome: "runner_busy", laneId: null, worktreePath: null, holder: null };
  if (occupied.blockedUntil !== null && occupied.blockedUntil > now) return { outcome: "paused_usage_limit", resumeAfter: occupied.blockedUntil };
  return { outcome: "runner_busy", laneId: occupied.laneId, worktreePath: occupied.worktreePath, holder: occupied.holder };
}

/** Ends the lane's own open run row, if it has one. `laneId` may be a subquery that finds the lane. */
export function endRun(db: Db, laneId: string | SQL, now: number, reason: RunEndReason) {
  return db
    .update(laneRunLog)
    .set({ endedAt: now, endReason: reason })
    .where(and(eq(laneRunLog.laneId, laneId), isNull(laneRunLog.endedAt)));
}

/** Frees the run lock only while this lane holds it. `laneId` may be a subquery that finds the lane. */
export function releaseLock(db: Db, laneId: string | SQL) {
  return db
    .update(runner)
    .set({ laneId: null, holder: null, leaseExpiresAt: null })
    .where(and(eq(runner.id, 1), eq(runner.laneId, laneId)));
}

type Wip = { commitSha: string; notes: string; dirtyFiles: number; unpushedCommits: number };

function wipColumns({ commitSha, notes, dirtyFiles, unpushedCommits }: Wip, now: number) {
  return { lastWipSha: commitSha, lastWipAt: now, notes, dirtyFiles, unpushedCommits };
}

export type CheckpointInput = Wip & { laneId: string; endRun: boolean };
export type CheckpointResult = { outcome: "saved"; state: LaneState | null } | LaneRefusal;

/** Saves the facts and renews the lease; ending the run releases the lock and leaves the lane idle. */
export async function checkpoint(db: Db, scope: Scope, now: number, input: CheckpointInput): Promise<CheckpointResult> {
  const lane = await findLane(db, scope, input.laneId);
  if (!lane) return { outcome: "not_found" };
  const refusal = refuse(lane);
  if (refusal) return refusal;

  const nextState = input.endRun ? "idle" : lane.state;
  const runnerWrite = input.endRun
    ? releaseLock(db, lane.id)
    : db
        .update(runner)
        .set({ leaseExpiresAt: now + LEASE_MS })
        .where(and(eq(runner.id, 1), eq(runner.laneId, lane.id)));
  const [saved] = await db.batch([
    db
      .update(lanes)
      .set({ ...wipColumns(input, now), ...(input.endRun && { state: "idle", stateAt: now }) })
      .where(eq(lanes.id, lane.id))
      .returning({ state: lanes.state }),
    runnerWrite,
    ...(input.endRun ? [endRun(db, lane.id, now, "ended")] : []),
  ]);
  return { outcome: "saved", state: saved[0]?.state ?? nextState };
}

export type PauseForLimitInput = Wip & { laneId: string; resumeAfter: number | null };
export type PauseForLimitResult = { outcome: "paused"; state: LaneState; blockedUntil: number | null } | LaneRefusal;

/** Stores the checkpoint and pauses the lane; a resume time also blocks every other lane until then. */
export async function pauseForLimit(db: Db, scope: Scope, now: number, input: PauseForLimitInput): Promise<PauseForLimitResult> {
  const lane = await findLane(db, scope, input.laneId);
  if (!lane) return { outcome: "not_found" };
  const refusal = refuse(lane);
  if (refusal) return refusal;

  const runnerWrite = input.resumeAfter === null ? releaseLock(db, lane.id) : blockUntil(db, lane.id, input.resumeAfter);
  await db.batch([
    db
      .update(lanes)
      .set({ ...wipColumns(input, now), state: "paused_usage_limit", stateAt: now })
      .where(eq(lanes.id, lane.id)),
    runnerWrite,
    endRun(db, lane.id, now, "paused_usage_limit"),
  ]);
  const [row] = await db.select({ blockedUntil: runner.blockedUntil }).from(runner).where(eq(runner.id, 1));
  return { outcome: "paused", state: "paused_usage_limit", blockedUntil: row?.blockedUntil ?? null };
}

/** A second pause may extend the block but never shorten it, and it only clears the lock this lane holds. */
function blockUntil(db: Db, laneId: string, resumeAfter: number) {
  const heldByThisLane = sql`CASE WHEN ${runner.laneId} = ${laneId} THEN NULL ELSE ${runner.laneId} END`;
  return db
    .insert(runner)
    .values({ id: 1, blockedUntil: resumeAfter, blockedReason: "usage_limit" })
    .onConflictDoUpdate({
      target: runner.id,
      set: {
        blockedUntil: sql`MAX(COALESCE(${runner.blockedUntil}, 0), ${resumeAfter})`,
        blockedReason: "usage_limit",
        laneId: heldByThisLane,
        holder: sql`CASE WHEN ${runner.laneId} = ${laneId} THEN NULL ELSE ${runner.holder} END`,
        leaseExpiresAt: sql`CASE WHEN ${runner.laneId} = ${laneId} THEN NULL ELSE ${runner.leaseExpiresAt} END`,
      },
    });
}

export type CloseLaneInput = { laneId: string; outcome: "merged" | "dropped"; prUrl?: string; dirtyFiles: number; unpushedCommits: number };
export type CloseLaneResult =
  | { outcome: "closed"; state: LaneState }
  | { outcome: "unchanged"; state: LaneState }
  | { outcome: "not_found" }
  | { outcome: "lane_closed" };

/** Closing the same way again changes nothing; closing the other way is a conflict. */
export async function closeLane(db: Db, scope: Scope, now: number, input: CloseLaneInput): Promise<CloseLaneResult> {
  const lane = await findLane(db, scope, input.laneId);
  if (!lane) return { outcome: "not_found" };
  if (lane.state === input.outcome) return { outcome: "unchanged", state: input.outcome };
  if (isClosed(lane.state)) return { outcome: "lane_closed" };

  await db.batch([
    db
      .update(lanes)
      .set({
        state: input.outcome,
        stateAt: now,
        dirtyFiles: input.dirtyFiles,
        unpushedCommits: input.unpushedCommits,
        ...(input.prUrl === undefined ? {} : { prUrl: input.prUrl }),
      })
      .where(eq(lanes.id, lane.id)),
    releaseLock(db, lane.id),
    endRun(db, lane.id, now, input.outcome),
  ]);
  return { outcome: "closed", state: input.outcome };
}

export type WorktreeDeletedResult =
  | { outcome: "deleted" }
  | { outcome: "unchanged" }
  | { outcome: "not_found" }
  | { outcome: "lane_not_closed"; state: LaneState | null }
  | { outcome: "unpushed_or_dirty" };

/** A missing count is not a zero count: the last report must say clean before the folder is called gone. */
export async function markWorktreeDeleted(db: Db, scope: Scope, now: number, laneId: string): Promise<WorktreeDeletedResult> {
  const lane = await findLane(db, scope, laneId);
  if (!lane) return { outcome: "not_found" };
  if (!isClosed(lane.state)) return { outcome: "lane_not_closed", state: lane.state };
  if (lane.dirtyFiles === null || lane.unpushedCommits === null || lane.dirtyFiles > 0 || lane.unpushedCommits > 0) {
    return { outcome: "unpushed_or_dirty" };
  }
  if (lane.worktreeDeletedAt !== null) return { outcome: "unchanged" };
  await db.update(lanes).set({ worktreeDeletedAt: now }).where(eq(lanes.id, lane.id));
  return { outcome: "deleted" };
}
