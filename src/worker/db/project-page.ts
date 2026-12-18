import { and, asc, count, eq, isNull, or, sql } from "drizzle-orm";
import type { Db } from "./client";
import { lastRunStartedAt } from "./lane-runs";
import { backlogItems, lanes, projects, runner, taskChecklistItems, taskEvents, tasks } from "./schema";
import { inScope, type Scope } from "./scope";

function readRunner(db: Db) {
  return db.select({ laneId: runner.laneId, leaseExpiresAt: runner.leaseExpiresAt }).from(runner).where(eq(runner.id, 1));
}

function findProject(db: Db, scope: Scope, projectSlug: string) {
  return db
    .select({ id: projects.id, name: projects.name, slug: projects.slug, repo: projects.repo })
    .from(projects)
    .where(and(eq(projects.slug, projectSlug), inScope(scope, projects.id)));
}

/** Everything the project page shows, as stored, or null when no project in scope has this slug. The spec text is never selected. */
export async function readProjectPageRows(db: Db, scope: Scope, projectSlug: string) {
  const [project] = await findProject(db, scope, projectSlug);
  if (!project) return null;
  // One batch is one snapshot, so a task cannot point at a lane the other queries did not see.
  // TODO(scale): this loads every task of the project, finished ones included, only to count them.
  const [itemRows, laneRows, taskRows, runnerRows] = await db.batch([
    db
      .select({
        id: backlogItems.id,
        title: backlogItems.title,
        column: backlogItems.column,
        flagReason: backlogItems.flagReason,
        flagRaisedAt: backlogItems.flagRaisedAt,
        movedAt: backlogItems.movedAt,
        createdAt: backlogItems.createdAt,
      })
      .from(backlogItems)
      .where(eq(backlogItems.projectId, project.id)),
    db
      .select({
        id: lanes.id,
        backlogItemId: lanes.backlogItemId,
        slug: lanes.slug,
        name: lanes.name,
        repo: lanes.repo,
        state: lanes.state,
        stateAt: lanes.stateAt,
        lastRunStartedAt: lastRunStartedAt(db),
        lastWipAt: lanes.lastWipAt,
        unpushedCommits: lanes.unpushedCommits,
        createdAt: lanes.createdAt,
      })
      .from(lanes)
      .where(eq(lanes.projectId, project.id)),
    db
      .select({
        id: tasks.id,
        laneId: tasks.laneId,
        title: tasks.title,
        status: tasks.status,
        flagReason: tasks.flagReason,
        flagRaisedAt: tasks.flagRaisedAt,
        movedAt: tasks.movedAt,
      })
      .from(tasks)
      .where(eq(tasks.projectId, project.id)),
    readRunner(db),
  ]);
  return { project, backlogItems: itemRows, lanes: laneRows, tasks: taskRows, runner: runnerRows[0] ?? null };
}

export type ProjectPageRows = NonNullable<Awaited<ReturnType<typeof readProjectPageRows>>>;

const laneColumns = (db: Db) => ({
  id: lanes.id,
  backlogItemId: lanes.backlogItemId,
  slug: lanes.slug,
  name: lanes.name,
  state: lanes.state,
  repo: lanes.repo,
  branch: lanes.branch,
  worktreePath: lanes.worktreePath,
  prUrl: lanes.prUrl,
  model: lanes.model,
  effort: lanes.effort,
  attempts: lanes.attempts,
  lastWipAt: lanes.lastWipAt,
  dirtyFiles: lanes.dirtyFiles,
  unpushedCommits: lanes.unpushedCommits,
  notes: lanes.notes,
  // For the stale rule only; the lane page does not send them.
  stateAt: lanes.stateAt,
  lastRunStartedAt: lastRunStartedAt(db),
});

/**
 * The lane `laneKey` names inside one project: the lane with that slug, else a lane with no slug and that id.
 * A slug always wins, so a slug that happens to equal another lane's id still opens its own lane.
 */
function findLane(db: Db, projectId: string, laneKey: string) {
  return db
    .select(laneColumns(db))
    .from(lanes)
    .where(and(eq(lanes.projectId, projectId), or(eq(lanes.slug, laneKey), and(isNull(lanes.slug), eq(lanes.id, laneKey)))))
    .orderBy(sql`${lanes.slug} IS NULL`)
    .limit(1);
}

/** Everything the lane page shows, as stored, or null when the project or the lane is not found. */
export async function readLanePageRows(db: Db, scope: Scope, input: { projectSlug: string; laneKey: string }) {
  const [project] = await findProject(db, scope, input.projectSlug);
  if (!project) return null;
  const [lane] = await findLane(db, project.id, input.laneKey);
  if (!lane) return null;
  const [itemRows, taskRows, checklistRows, runnerRows] = await db.batch([
    db.select({ id: backlogItems.id, title: backlogItems.title }).from(backlogItems).where(eq(backlogItems.id, lane.backlogItemId)),
    db
      .select({
        id: tasks.id,
        title: tasks.title,
        status: tasks.status,
        prUrl: tasks.prUrl,
        flagRaisedAt: tasks.flagRaisedAt,
        createdAt: tasks.createdAt,
      })
      .from(tasks)
      .where(eq(tasks.laneId, lane.id)),
    // One count per task that has items; a task with none has no row.
    db
      .select({ taskId: taskChecklistItems.taskId, done: count(taskChecklistItems.doneAt), total: count() })
      .from(taskChecklistItems)
      .innerJoin(tasks, eq(tasks.id, taskChecklistItems.taskId))
      .where(eq(tasks.laneId, lane.id))
      .groupBy(taskChecklistItems.taskId),
    readRunner(db),
  ]);
  return { project, feature: itemRows[0] ?? null, lane, tasks: taskRows, checklists: checklistRows, runner: runnerRows[0] ?? null };
}

export type LanePageRows = NonNullable<Awaited<ReturnType<typeof readLanePageRows>>>;

/**
 * Everything the task page shows, as stored, or null unless the whole chain matches:
 * the project, the lane in that project (found as on the lane page), and the task in that lane and project.
 */
export async function readTaskPageRows(db: Db, scope: Scope, input: { projectSlug: string; laneKey: string; taskId: string }) {
  const [project] = await findProject(db, scope, input.projectSlug);
  if (!project) return null;
  const [lane] = await findLane(db, project.id, input.laneKey);
  if (!lane) return null;
  const [itemRows, taskRows, eventRows, checklistRows] = await db.batch([
    db.select({ id: backlogItems.id, title: backlogItems.title }).from(backlogItems).where(eq(backlogItems.id, lane.backlogItemId)),
    db
      .select({
        id: tasks.id,
        title: tasks.title,
        status: tasks.status,
        description: tasks.description,
        prUrl: tasks.prUrl,
        chatUrl: tasks.chatUrl,
        flagReason: tasks.flagReason,
        flagRaisedAt: tasks.flagRaisedAt,
        movedAt: tasks.movedAt,
        createdAt: tasks.createdAt,
        finishedAt: tasks.finishedAt,
      })
      .from(tasks)
      .where(and(eq(tasks.id, input.taskId), eq(tasks.laneId, lane.id), eq(tasks.projectId, project.id))),
    db
      .select({ kind: taskEvents.kind, at: taskEvents.at, actorRole: taskEvents.actorRole })
      .from(taskEvents)
      .where(eq(taskEvents.taskId, input.taskId))
      .orderBy(asc(taskEvents.at), sql`${taskEvents}.rowid`),
    db
      .select({ id: taskChecklistItems.id, text: taskChecklistItems.text, doneAt: taskChecklistItems.doneAt })
      .from(taskChecklistItems)
      .where(eq(taskChecklistItems.taskId, input.taskId))
      .orderBy(asc(taskChecklistItems.position)),
  ]);
  const [task] = taskRows;
  if (!task) return null;
  return {
    project,
    feature: itemRows[0] ?? null,
    lane: { id: lane.id, slug: lane.slug, name: lane.name, repo: lane.repo },
    task,
    events: eventRows,
    checklist: checklistRows,
  };
}

export type TaskPageRows = NonNullable<Awaited<ReturnType<typeof readTaskPageRows>>>;
