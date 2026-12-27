import { and, eq, gte, inArray, isNotNull, isNull, max, or } from "drizzle-orm";
import type { Db } from "./client";
import { lastRunStartedAt } from "./lane-runs";
import { backlogItems, laneRunLog, lanes, projects, runner, tasks } from "./schema";
import { inScope, type Scope } from "./scope";

/**
 * Everything the overview shows, as stored: one batch, so one snapshot. Done tasks are read only from `doneSince` on.
 * No joins, because projects and lanes both have a "name" column. The spec text and the lane notes are never selected.
 */
export async function readOverviewRows(db: Db, scope: Scope, doneSince: number) {
  const [projectRows, itemRows, laneRows, taskRows, activityRows, doneRows, runnerRows, openRunRows] = await db.batch([
    db.select({ id: projects.id, name: projects.name, slug: projects.slug, repo: projects.repo }).from(projects).where(inScope(scope, projects.id)),
    db
      .select({
        id: backlogItems.id,
        projectId: backlogItems.projectId,
        title: backlogItems.title,
        column: backlogItems.column,
        chatUrl: backlogItems.chatUrl,
        flagReason: backlogItems.flagReason,
        flagChatUrl: backlogItems.flagChatUrl,
        flagRaisedAt: backlogItems.flagRaisedAt,
        movedAt: backlogItems.movedAt,
      })
      .from(backlogItems)
      .where(inScope(scope, backlogItems.projectId)),
    db
      .select({
        id: lanes.id,
        projectId: lanes.projectId,
        backlogItemId: lanes.backlogItemId,
        slug: lanes.slug,
        name: lanes.name,
        repo: lanes.repo,
        state: lanes.state,
        stateAt: lanes.stateAt,
        lastRunStartedAt: lastRunStartedAt(db),
        lastWipAt: lanes.lastWipAt,
        unpushedCommits: lanes.unpushedCommits,
      })
      .from(lanes)
      .where(inScope(scope, lanes.projectId)),
    // Open tasks, and finished ones only while flagged.
    db
      .select({
        id: tasks.id,
        laneId: tasks.laneId,
        projectId: tasks.projectId,
        title: tasks.title,
        status: tasks.status,
        chatUrl: tasks.chatUrl,
        flagReason: tasks.flagReason,
        flagChatUrl: tasks.flagChatUrl,
        flagRaisedAt: tasks.flagRaisedAt,
        movedAt: tasks.movedAt,
      })
      .from(tasks)
      .where(and(or(inArray(tasks.status, ["in_progress", "pr_open"]), isNotNull(tasks.flagRaisedAt)), inScope(scope, tasks.projectId))),
    // The latest task move per project, finished tasks included, without loading them.
    db
      .select({ projectId: tasks.projectId, movedAt: max(tasks.movedAt) })
      .from(tasks)
      .where(inScope(scope, tasks.projectId))
      .groupBy(tasks.projectId),
    db
      .select({ projectId: tasks.projectId, finishedAt: tasks.finishedAt })
      .from(tasks)
      .where(and(eq(tasks.status, "done"), gte(tasks.finishedAt, doneSince), inScope(scope, tasks.projectId))),
    db.select({ laneId: runner.laneId, leaseExpiresAt: runner.leaseExpiresAt, blockedUntil: runner.blockedUntil }).from(runner).where(eq(runner.id, 1)),
    db
      .select({ laneId: laneRunLog.laneId, startedAt: laneRunLog.startedAt, model: laneRunLog.model, attempt: laneRunLog.attempt })
      .from(laneRunLog)
      .where(isNull(laneRunLog.endedAt)),
  ]);
  return {
    projects: projectRows,
    backlogItems: itemRows,
    lanes: laneRows,
    tasks: taskRows,
    lastTaskMoves: activityRows,
    done: doneRows,
    runner: runnerRows[0] ?? null,
    openRuns: openRunRows,
  };
}

export type OverviewRows = Awaited<ReturnType<typeof readOverviewRows>>;
