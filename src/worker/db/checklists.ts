import { and, asc, eq, exists, gt, isNull, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import type { WriterRole } from "../../shared/writer-roles";
import type { Db } from "./client";
import { runner, taskChecklistItems as items, tasks } from "./schema";
import { inScope, type Scope } from "./scope";
import { insertEvent } from "./tasks";

type CurrentItem = { id: string; text: string; doneAt: number | null };

export type ChecklistPlan =
  | { kind: "unchanged" }
  | { kind: "conflict" }
  | { kind: "set"; keep: { id: string; position: number }[]; insert: { text: string; position: number }[] };

/**
 * How to turn the current items, in position order, into `texts`. Each ticked item keeps its row and moves to the first
 * unused equal text; every unticked item is replaced by a new row. A ticked item with no equal text is a conflict,
 * because a tick is never undone. Pure.
 */
export function planChecklist(current: readonly CurrentItem[], texts: readonly string[]): ChecklistPlan {
  if (current.length === texts.length && current.every((item, index) => item.text === texts[index])) return { kind: "unchanged" };
  const used = new Set<number>();
  const keep: { id: string; position: number }[] = [];
  for (const item of current) {
    if (item.doneAt === null) continue;
    const position = texts.findIndex((text, index) => text === item.text && !used.has(index));
    if (position === -1) return { kind: "conflict" };
    used.add(position);
    keep.push({ id: item.id, position });
  }
  const insert = texts.flatMap((text, position) => (used.has(position) ? [] : [{ text, position }]));
  return { kind: "set", keep, insert };
}

function readChecklist(db: Db, scope: Scope, taskId: string) {
  return db
    .batch([
      db
        .select({ rev: tasks.checklistRev })
        .from(tasks)
        .where(and(eq(tasks.id, taskId), inScope(scope, tasks.projectId))),
      db
        .select({ id: items.id, text: items.text, doneAt: items.doneAt })
        .from(items)
        .innerJoin(tasks, eq(tasks.id, items.taskId))
        .where(and(eq(items.taskId, taskId), inScope(scope, tasks.projectId)))
        .orderBy(asc(items.position)),
    ])
    .then(([[task], current]) => (task ? { rev: task.rev, current } : null));
}

type ChecklistWrite = { taskId: string; plan: Extract<ChecklistPlan, { kind: "set" }>; readRev: number };

/**
 * Applies a plan only while the task still holds `readRev`: every statement carries that guard and the last one bumps it,
 * so a replace or a tick since the read makes the whole batch write nothing. False when it wrote nothing.
 */
export async function writeChecklist(db: Db, scope: Scope, role: WriterRole, { taskId, plan, readRev }: ChecklistWrite): Promise<boolean> {
  const unchangedSinceRead = and(eq(tasks.id, taskId), inScope(scope, tasks.projectId), eq(tasks.checklistRev, readRev));
  const taskUnchanged = exists(db.select({ one: sql`1` }).from(tasks).where(unchangedSinceRead));
  const count = plan.keep.length + plan.insert.length;
  const results = await db.batch([
    insertEvent(db, unchangedSinceRead, { kind: "checklist_set", at: Date.now(), role, note: sql`${count === 1 ? "1 item" : `${count} items`}` }),
    ...plan.keep.map(({ id, position }) =>
      db
        .update(items)
        .set({ position })
        .where(and(eq(items.id, id), eq(items.taskId, taskId), taskUnchanged)),
    ),
    db.delete(items).where(and(eq(items.taskId, taskId), isNull(items.doneAt), taskUnchanged)),
    ...plan.insert.map(({ text, position }) =>
      db.insert(items).select(
        db
          .select({
            id: sql`${uuidv7()}`.as("id"),
            taskId: tasks.id,
            position: sql`${position}`.as("position"),
            text: sql`${text}`.as("text"),
            doneAt: sql`NULL`.as("done_at"),
            doneByRole: sql`NULL`.as("done_by_role"),
          })
          .from(tasks)
          .where(unchangedSinceRead),
      ),
    ),
    db
      .update(tasks)
      .set({ checklistRev: sql`${tasks.checklistRev} + 1` })
      .where(unchangedSinceRead)
      .returning({ id: tasks.id }),
  ]);
  const bumped = results[results.length - 1];
  return Array.isArray(bumped) && bumped.length === 1;
}

export type SetChecklistResult =
  | { outcome: "set" }
  | { outcome: "unchanged" }
  | { outcome: "conflict"; reason: "ticked_item_missing" | "checklist_changed" }
  | { outcome: "not_found" };

type SetInput = { taskId: string; texts: readonly string[] };

/** Replaces a task's checklist with `texts`, in order. Same texts in the same order write nothing. */
export async function setChecklist(db: Db, scope: Scope, role: WriterRole, { taskId, texts }: SetInput): Promise<SetChecklistResult> {
  const read = await readChecklist(db, scope, taskId);
  if (!read) return { outcome: "not_found" };
  const plan = planChecklist(read.current, texts);
  if (plan.kind === "unchanged") return { outcome: "unchanged" };
  if (plan.kind === "conflict") return { outcome: "conflict", reason: "ticked_item_missing" };
  const written = await writeChecklist(db, scope, role, { taskId, plan, readRev: read.rev });
  return written ? { outcome: "set" } : { outcome: "conflict", reason: "checklist_changed" };
}

export type TickItemResult = { outcome: "ticked" } | { outcome: "already_ticked" } | { outcome: "not_claimed" } | { outcome: "not_found" };

type TickInput = { taskId: string; itemId: string };

/**
 * Ticks one unticked item, only while `holder` holds an unexpired run lock on the task's lane. Every statement carries
 * that condition; the event and the rev bump come before the tick so they still see the item unticked.
 */
export async function tickItem(db: Db, scope: Scope, role: WriterRole, holder: string, now: number, { taskId, itemId }: TickInput): Promise<TickItemResult> {
  const laneHeld = exists(
    db
      .select({ one: sql`1` })
      .from(runner)
      .where(and(eq(runner.id, 1), eq(runner.laneId, tasks.laneId), eq(runner.holder, holder), gt(runner.leaseExpiresAt, now))),
  );
  const taskHeld = and(eq(tasks.id, taskId), inScope(scope, tasks.projectId), laneHeld);
  const unticked = and(eq(items.id, itemId), eq(items.taskId, taskId), isNull(items.doneAt));
  const tickable = and(taskHeld, exists(db.select({ one: sql`1` }).from(items).where(unticked)));
  const [, , ticked] = await db.batch([
    insertEvent(db, tickable, {
      kind: "checklist_ticked",
      at: now,
      role,
      note: sql`'item ' || (SELECT ${items.position} + 1 FROM ${items} WHERE ${items.id} = ${itemId})`,
    }),
    db
      .update(tasks)
      .set({ checklistRev: sql`${tasks.checklistRev} + 1` })
      .where(tickable),
    db
      .update(items)
      .set({ doneAt: now, doneByRole: role })
      .where(and(unticked, exists(db.select({ one: sql`1` }).from(tasks).where(taskHeld))))
      .returning({ id: items.id }),
  ]);
  if (ticked.length === 1) return { outcome: "ticked" };

  // Not atomic with the batch: it only explains a refusal that has already happened.
  const [found] = await db
    .select({ doneAt: items.doneAt })
    .from(items)
    .innerJoin(tasks, eq(tasks.id, items.taskId))
    .where(and(eq(items.id, itemId), eq(items.taskId, taskId), inScope(scope, tasks.projectId)));
  if (!found) return { outcome: "not_found" };
  return found.doneAt === null ? { outcome: "not_claimed" } : { outcome: "already_ticked" };
}
