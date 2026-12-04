import { and, eq, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import type { Db } from "./client";
import { backlogItems, projects } from "./schema";
import { inScope, type Scope } from "./scope";

export type CreateBacklogItemResult = { outcome: "created"; id: string } | { outcome: "not_found" };

/** The item starts in the queue. The project check and the insert are one statement. */
export async function createBacklogItem(
  db: Db,
  scope: Scope,
  input: { projectId: string; title: string; chatUrl: string },
): Promise<CreateBacklogItemResult> {
  const id = uuidv7();
  const now = Date.now();
  const inserted = await db.all<{ id: string }>(sql`
    INSERT INTO backlog_items (id, project_id, title, spec, "column", chat_url, moved_at, created_at)
    SELECT ${id}, projects.id, ${input.title}, NULL, 'queue', ${input.chatUrl}, ${now}, ${now}
    FROM projects
    WHERE projects.id = ${input.projectId} AND ${inScope(scope, projects.id)}
    RETURNING id`);
  return inserted.length === 1 ? { outcome: "created", id } : { outcome: "not_found" };
}

export type WriteSpecResult = { outcome: "written"; column: "queue" | "spec" } | { outcome: "not_found" };

/** Sets the spec text and moves queue -> spec. `moved_at` only changes when the column does. */
export async function writeSpec(db: Db, scope: Scope, input: { backlogItemId: string; spec: string }): Promise<WriteSpecResult> {
  const [row] = await db
    .update(backlogItems)
    .set({
      spec: input.spec,
      column: "spec",
      movedAt: sql`CASE WHEN ${backlogItems.column} = 'queue' THEN ${Date.now()} ELSE ${backlogItems.movedAt} END`,
    })
    .where(and(eq(backlogItems.id, input.backlogItemId), inScope(scope, backlogItems.projectId)))
    .returning({ column: backlogItems.column });
  return row ? { outcome: "written", column: row.column } : { outcome: "not_found" };
}

/** One backlog item with its spec text. Null when out of scope. */
export async function getBacklogItem(db: Db, scope: Scope, backlogItemId: string) {
  const [item] = await db
    .select()
    .from(backlogItems)
    .where(and(eq(backlogItems.id, backlogItemId), inScope(scope, backlogItems.projectId)));
  return item ?? null;
}
