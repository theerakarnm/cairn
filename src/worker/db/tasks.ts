import { and, asc, eq, inArray, or, type SQL, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import type { EventActorRole, WriterRole } from "../../shared/writer-roles";
import type { Db } from "./client";
import { lanes, taskChecklistItems, taskEvents, tasks } from "./schema";
import { inScope, type Scope } from "./scope";
import { isEnding, TASK_MOVES, type TaskEventKind, type TaskMove } from "./task-moves";

type NewEvent = { kind: TaskEventKind; at: number; role: EventActorRole; note?: SQL };

/**
 * Writes one event for the task row that `where` matches, and none when it matches nothing.
 * Batched before the change with the change's own WHERE, so the event exists exactly when the change happened.
 */
// A query builder, not raw sql: drizzle's D1 batch() cannot bind parameters of raw statements.
export function insertEvent(db: Db, where: SQL | undefined, { kind, at, role, note }: NewEvent) {
  return db.insert(taskEvents).select(
    db
      .select({
        id: sql`${uuidv7()}`.as("id"),
        taskId: tasks.id,
        kind: sql`${kind}`.as("kind"),
        at: sql`${at}`.as("at"),
        actorRole: sql`${role}`.as("actor_role"),
        note: (note ?? sql`NULL`).as("note"),
      })
      .from(tasks)
      .where(where),
  );
}

export type CreateTaskResult = { outcome: "created"; id: string } | { outcome: "not_found" };

/** The task starts in progress and takes its project from the lane, inside the same statement that checks scope. */
export async function createTask(
  db: Db,
  scope: Scope,
  role: WriterRole,
  input: { laneId: string; title: string; description: string | null; chatUrl: string },
): Promise<CreateTaskResult> {
  const id = uuidv7();
  const now = Date.now();
  const [inserted] = await db.batch([
    db
      .insert(tasks)
      .select(
        db
          .select({
            id: sql`${id}`.as("id"),
            laneId: lanes.id,
            projectId: lanes.projectId,
            title: sql`${input.title}`.as("title"),
            description: sql`${input.description}`.as("description"),
            status: sql`'in_progress'`.as("status"),
            prUrl: sql`NULL`.as("pr_url"),
            finishedAt: sql`NULL`.as("finished_at"),
            chatUrl: sql`${input.chatUrl}`.as("chat_url"),
            flagReason: sql`NULL`.as("flag_reason"),
            flagChatUrl: sql`NULL`.as("flag_chat_url"),
            flagRaisedAt: sql`NULL`.as("flag_raised_at"),
            movedAt: sql`${now}`.as("moved_at"),
            createdAt: sql`${now}`.as("created_at"),
            checklistRev: sql`0`.as("checklist_rev"),
          })
          .from(lanes)
          .where(and(eq(lanes.id, input.laneId), inScope(scope, lanes.projectId))),
      )
      .returning({ id: tasks.id }),
    insertEvent(db, eq(tasks.id, id), { kind: "created", at: now, role }),
  ]);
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
export async function moveTask(db: Db, scope: Scope, role: WriterRole, { taskId, move, prUrl }: MoveInput): Promise<MoveTaskResult> {
  const { from, to, event } = TASK_MOVES[move];
  const now = Date.now();
  const movable = and(eq(tasks.id, taskId), inScope(scope, tasks.projectId), inArray(tasks.status, from));
  const [, moved] = await db.batch([
    insertEvent(db, movable, { kind: event, at: now, role }),
    db
      .update(tasks)
      .set({ status: to, movedAt: now, finishedAt: isEnding(to) ? now : null, ...(prUrl && { prUrl }) })
      .where(movable)
      .returning({ id: tasks.id }),
  ]);
  if (moved.length === 1) return { outcome: "moved" };

  // A PR that is already open may get a new URL; moved_at stays.
  if (prUrl) {
    const retargetable = and(eq(tasks.id, taskId), inScope(scope, tasks.projectId), eq(tasks.status, to), sql`${tasks.prUrl} IS NOT ${prUrl}`);
    const [, retargeted] = await db.batch([
      insertEvent(db, retargetable, { kind: "pr_updated", at: now, role }),
      db.update(tasks).set({ prUrl }).where(retargetable).returning({ id: tasks.id }),
    ]);
    if (retargeted.length === 1) return { outcome: "pr_url_updated" };
  }

  const [current] = await db
    .select({ status: tasks.status })
    .from(tasks)
    .where(and(eq(tasks.id, taskId), inScope(scope, tasks.projectId)));
  if (!current) return { outcome: "not_found" };
  return current.status === to ? { outcome: "unchanged" } : { outcome: "conflict", status: current.status };
}

export type UpdateTaskResult = { outcome: "updated" } | { outcome: "unchanged" } | { outcome: "not_found" };

type UpdateInput = { taskId: string; title?: string; description?: string | null };

/** Changes only the fields that were sent, on a task of any status. The event names the changed fields, never their text. */
export async function updateTask(db: Db, scope: Scope, role: WriterRole, { taskId, title, description }: UpdateInput): Promise<UpdateTaskResult> {
  const fields = [
    ...(title === undefined ? [] : [{ name: "title", differs: sql`${tasks.title} IS NOT ${title}` }]),
    ...(description === undefined ? [] : [{ name: "description", differs: sql`${tasks.description} IS NOT ${description}` }]),
  ];
  const changed = and(eq(tasks.id, taskId), inScope(scope, tasks.projectId), or(...fields.map((field) => field.differs)));
  const note = sql`LTRIM(${sql.join(
    fields.map((field) => sql`CASE WHEN ${field.differs} THEN ${`,${field.name}`} ELSE '' END`),
    sql` || `,
  )}, ',')`;
  const [, updated] = await db.batch([
    insertEvent(db, changed, { kind: "updated", at: Date.now(), role, note }),
    db
      .update(tasks)
      .set({ ...(title !== undefined && { title }), ...(description !== undefined && { description }) })
      .where(changed)
      .returning({ id: tasks.id }),
  ]);
  if (updated.length === 1) return { outcome: "updated" };
  const [current] = await db
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.id, taskId), inScope(scope, tasks.projectId)));
  return current ? { outcome: "unchanged" } : { outcome: "not_found" };
}

/**
 * One task with its events, oldest first and by write order on equal times, and its checklist in position order.
 * Its project is copied from its lane, so this is the lane's scope too. Null when out of scope.
 */
export async function getTask(db: Db, scope: Scope, taskId: string) {
  const [taskRows, eventRows, checklist] = await db.batch([
    db
      .select()
      .from(tasks)
      .where(and(eq(tasks.id, taskId), inScope(scope, tasks.projectId))),
    db
      .select({ kind: taskEvents.kind, at: taskEvents.at, actorRole: taskEvents.actorRole, note: taskEvents.note })
      .from(taskEvents)
      .innerJoin(tasks, eq(tasks.id, taskEvents.taskId))
      .where(and(eq(taskEvents.taskId, taskId), inScope(scope, tasks.projectId)))
      .orderBy(asc(taskEvents.at), sql`${taskEvents}.rowid`),
    db
      .select({
        id: taskChecklistItems.id,
        position: taskChecklistItems.position,
        text: taskChecklistItems.text,
        doneAt: taskChecklistItems.doneAt,
        doneByRole: taskChecklistItems.doneByRole,
      })
      .from(taskChecklistItems)
      .innerJoin(tasks, eq(tasks.id, taskChecklistItems.taskId))
      .where(and(eq(taskChecklistItems.taskId, taskId), inScope(scope, tasks.projectId)))
      .orderBy(asc(taskChecklistItems.position)),
  ]);
  const [task] = taskRows;
  return task ? { task, events: eventRows, checklist } : null;
}
