import { and, eq, inArray, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import type { Db } from "./client";
import { lanes, tasks } from "./schema";
import { inScope, type Scope } from "./scope";
import { isEnding, TASK_MOVES, type TaskMove } from "./task-moves";

export type CreateTaskResult = { outcome: "created"; id: string } | { outcome: "not_found" };

/** The task starts in progress and takes its project from the lane, inside the same statement that checks scope. */
export async function createTask(
  db: Db,
  scope: Scope,
  input: { laneId: string; title: string; chatUrl: string },
): Promise<CreateTaskResult> {
  const id = uuidv7();
  const now = Date.now();
  const inserted = await db.all<{ id: string }>(sql`
    INSERT INTO tasks (id, lane_id, project_id, title, status, pr_url, finished_at, chat_url, moved_at, created_at)
    SELECT ${id}, lanes.id, lanes.project_id, ${input.title}, 'in_progress', NULL, NULL, ${input.chatUrl}, ${now}, ${now}
    FROM lanes
    WHERE lanes.id = ${input.laneId} AND ${inScope(scope, lanes.projectId)}
    RETURNING id`);
  return inserted.length === 1 ? { outcome: "created", id } : { outcome: "not_found" };
}

export type MoveTaskResult =
  | { outcome: "moved" }
  | { outcome: "pr_url_updated" }
  | { outcome: "unchanged" }
  | { outcome: "not_found" }
  | { outcome: "conflict"; status: string };

type MoveInput = { taskId: string; move: TaskMove; prUrl?: string };

/**
 * Applies one move while the task still has an allowed status. When nothing changes,
 * one scoped read tells a task that is already there from a missing or conflicting one.
 */
export async function moveTask(db: Db, scope: Scope, { taskId, move, prUrl }: MoveInput): Promise<MoveTaskResult> {
  const { from, to } = TASK_MOVES[move];
  const now = Date.now();
  const moved = await db
    .update(tasks)
    .set({ status: to, movedAt: now, finishedAt: isEnding(to) ? now : null, ...(prUrl && { prUrl }) })
    .where(and(eq(tasks.id, taskId), inScope(scope, tasks.projectId), inArray(tasks.status, from)))
    .returning({ id: tasks.id });
  if (moved.length === 1) return { outcome: "moved" };

  // A PR that is already open may get a new URL; moved_at stays.
  if (prUrl) {
    const retargeted = await db
      .update(tasks)
      .set({ prUrl })
      .where(and(eq(tasks.id, taskId), inScope(scope, tasks.projectId), eq(tasks.status, to), sql`${tasks.prUrl} IS NOT ${prUrl}`))
      .returning({ id: tasks.id });
    if (retargeted.length === 1) return { outcome: "pr_url_updated" };
  }

  const [current] = await db
    .select({ status: tasks.status })
    .from(tasks)
    .where(and(eq(tasks.id, taskId), inScope(scope, tasks.projectId)));
  if (!current) return { outcome: "not_found" };
  return current.status === to ? { outcome: "unchanged" } : { outcome: "conflict", status: current.status };
}

/** One task. Its project is copied from its lane, so this is the lane's scope too. Null when out of scope. */
export async function getTask(db: Db, scope: Scope, taskId: string) {
  const [task] = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.id, taskId), inScope(scope, tasks.projectId)));
  return task ?? null;
}
