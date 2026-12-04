import { sql } from "drizzle-orm";
import type { Db } from "./client";
import { backlogItems, tasks } from "./schema";
import { inScope, type Scope } from "./scope";

export type FlagTarget = { kind: "backlog_item" | "task"; id: string };

const FLAGGABLE = {
  backlog_item: { table: sql`backlog_items`, projectId: backlogItems.projectId },
  task: { table: sql`tasks`, projectId: tasks.projectId },
};

export type RaiseFlagResult = { outcome: "raised"; title: string } | { outcome: "already_raised" } | { outcome: "not_found" };

/**
 * Raises the flag only while none is up, in one conditional statement. A caller that gets "raised"
 * is the one writer that moved the card from unflagged to flagged, so it is the one to push.
 */
export async function raiseFlag(db: Db, scope: Scope, target: FlagTarget, flag: { reason: string; chatUrl: string }): Promise<RaiseFlagResult> {
  const { table, projectId } = FLAGGABLE[target.kind];
  const raised = await db.all<{ title: string }>(sql`
    UPDATE ${table}
    SET flag_reason = ${flag.reason}, flag_chat_url = ${flag.chatUrl}, flag_raised_at = ${Date.now()}
    WHERE id = ${target.id} AND ${inScope(scope, projectId)} AND flag_raised_at IS NULL
    RETURNING title`);
  if (raised[0]) return { outcome: "raised", title: raised[0].title };
  return (await exists(db, scope, target)) ? { outcome: "already_raised" } : { outcome: "not_found" };
}

export type ClearFlagResult = { outcome: "cleared" } | { outcome: "unchanged" } | { outcome: "not_found" };

/** Clears the flag if one is up. Clearing a card that has no flag changes nothing. */
export async function clearFlag(db: Db, scope: Scope, target: FlagTarget): Promise<ClearFlagResult> {
  const { table, projectId } = FLAGGABLE[target.kind];
  const cleared = await db.all<{ id: string }>(sql`
    UPDATE ${table}
    SET flag_reason = NULL, flag_chat_url = NULL, flag_raised_at = NULL
    WHERE id = ${target.id} AND ${inScope(scope, projectId)} AND flag_raised_at IS NOT NULL
    RETURNING id`);
  if (cleared.length === 1) return { outcome: "cleared" };
  return (await exists(db, scope, target)) ? { outcome: "unchanged" } : { outcome: "not_found" };
}

async function exists(db: Db, scope: Scope, target: FlagTarget) {
  const { table, projectId } = FLAGGABLE[target.kind];
  const rows = await db.all<{ id: string }>(sql`SELECT id FROM ${table} WHERE id = ${target.id} AND ${inScope(scope, projectId)}`);
  return rows.length === 1;
}
