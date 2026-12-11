import { and, asc, desc, eq, sql } from "drizzle-orm";
import { v7 as uuidv7 } from "uuid";
import type { Db } from "./client";
import { backlogItems, lanes, projects, tasks } from "./schema";
import { inScope, type Scope } from "./scope";

export type CreateLaneResult =
  | { outcome: "created"; id: string }
  | { outcome: "slug_taken"; laneId: string }
  | { outcome: "not_found" };

export type NewLane = { backlogItemId: string; name: string; slug: string; repo: string; branch?: string };

/** The lane takes its project from the backlog item, inside the same statement that checks scope. */
export async function createLane(db: Db, scope: Scope, now: number, input: NewLane): Promise<CreateLaneResult> {
  const id = uuidv7();
  const branch = input.branch ?? input.slug;
  const worktreePath = `~/wt/${input.repo}/${input.slug}`;
  // A bare INSERT..SELECT would read ON CONFLICT as a join, so the SELECT keeps its WHERE.
  const inserted = await db.all<{ id: string }>(sql`
    INSERT INTO lanes (id, backlog_item_id, project_id, name, created_at, slug, repo, branch, worktree_path, state, state_at)
    SELECT ${id}, backlog_items.id, backlog_items.project_id, ${input.name}, ${now}, ${input.slug}, ${input.repo}, ${branch}, ${worktreePath}, 'new', ${now}
    FROM backlog_items
    WHERE backlog_items.id = ${input.backlogItemId} AND ${inScope(scope, backlogItems.projectId)}
    ON CONFLICT (project_id, slug) WHERE slug IS NOT NULL DO NOTHING
    RETURNING id`);
  if (inserted.length === 1) return { outcome: "created", id };

  const [existing] = await db.all<{ id: string }>(sql`
    SELECT lanes.id FROM lanes
    JOIN backlog_items ON backlog_items.project_id = lanes.project_id
    WHERE backlog_items.id = ${input.backlogItemId} AND lanes.slug = ${input.slug} AND ${inScope(scope, backlogItems.projectId)}`);
  if (existing) return { outcome: "slug_taken", laneId: existing.id };
  return { outcome: "not_found" };
}

/** A project's lanes, newest first, at most `limit`. Null when the project is out of scope, so a foreign project reads as a missing one. */
export async function listLanes(db: Db, scope: Scope, input: { projectId: string; limit: number }) {
  // One more row than asked tells a full page from a cut one.
  const [projectRows, laneRows] = await db.batch([
    db.select({ id: projects.id }).from(projects).where(and(eq(projects.id, input.projectId), inScope(scope, projects.id))),
    db
      .select()
      .from(lanes)
      .where(and(eq(lanes.projectId, input.projectId), inScope(scope, lanes.projectId)))
      .orderBy(desc(lanes.createdAt), desc(lanes.id))
      .limit(input.limit + 1),
  ]);
  if (projectRows.length === 0) return null;
  return { lanes: laneRows.slice(0, input.limit), truncated: laneRows.length > input.limit };
}

/** One lane with all its tasks, oldest first. Null when out of scope. */
export async function getLane(db: Db, scope: Scope, laneId: string) {
  const [laneRows, taskRows] = await db.batch([
    db.select().from(lanes).where(and(eq(lanes.id, laneId), inScope(scope, lanes.projectId))),
    db
      .select()
      .from(tasks)
      .where(and(eq(tasks.laneId, laneId), inScope(scope, tasks.projectId)))
      .orderBy(asc(tasks.createdAt), asc(tasks.id)),
  ]);
  const [lane] = laneRows;
  return lane ? { lane, tasks: taskRows } : null;
}
