import { sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import type { Db } from "./client";
import { backlogItems } from "./schema";
import { inScope, type Scope } from "./scope";

export type CreateLaneResult = { outcome: "created"; id: string } | { outcome: "not_found" };

/** The lane takes its project from the backlog item, inside the same statement that checks scope. */
export async function createLane(db: Db, scope: Scope, input: { backlogItemId: string; name: string }): Promise<CreateLaneResult> {
  const id = uuidv7();
  const inserted = await db.all<{ id: string }>(sql`
    INSERT INTO lanes (id, backlog_item_id, project_id, name, created_at)
    SELECT ${id}, backlog_items.id, backlog_items.project_id, ${input.name}, ${Date.now()}
    FROM backlog_items
    WHERE backlog_items.id = ${input.backlogItemId} AND ${inScope(scope, backlogItems.projectId)}
    RETURNING id`);
  return inserted.length === 1 ? { outcome: "created", id } : { outcome: "not_found" };
}
