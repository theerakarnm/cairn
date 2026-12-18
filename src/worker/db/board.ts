import { LANE_STATES, type LaneState } from "./lane-states";
import { backlogItems, laneRunLog, lanes, projects, runner, tasks } from "./schema";
import { eq, and, desc, gte, inArray, isNull, lt, or } from "drizzle-orm";
import type { DayBounds } from "../board/bangkok-day";
import type { Db } from "./client";
import { lastRunStartedAt } from "./lane-runs";
import { inScope, type Scope } from "./scope";

/** Everything the board shows, as stored. The spec text is never selected. */
export async function readBoardRows(db: Db, scope: Scope) {
  // One batch is one snapshot, so a task cannot point at a lane the other queries did not see.
  // TODO(scale): the board read loads every task and shapeBoard then keeps only the newest done ones, so the read still grows with the done tasks.
  const [projectRows, backlogItemRows, laneRows, taskRows] = await db.batch([
    db.select({ id: projects.id, name: projects.name }).from(projects).where(inScope(scope, projects.id)),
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
      .select({ id: lanes.id, backlogItemId: lanes.backlogItemId, name: lanes.name, worktreePath: lanes.worktreePath, lastWipAt: lanes.lastWipAt })
      .from(lanes).where(inScope(scope, lanes.projectId)),
    db
      .select({
        id: tasks.id,
        laneId: tasks.laneId,
        projectId: tasks.projectId,
        title: tasks.title,
        status: tasks.status,
        prUrl: tasks.prUrl,
        finishedAt: tasks.finishedAt,
        chatUrl: tasks.chatUrl,
        flagReason: tasks.flagReason,
        flagChatUrl: tasks.flagChatUrl,
        flagRaisedAt: tasks.flagRaisedAt,
        movedAt: tasks.movedAt,
      })
      .from(tasks)
      .where(inScope(scope, tasks.projectId)),
  ]);
  return { projects: projectRows, backlogItems: backlogItemRows, lanes: laneRows, tasks: taskRows };
}

export type BoardRows = Awaited<ReturnType<typeof readBoardRows>>;

/** The states a lane can have while its worktree may still be on disk; a lane that is still "new" has no worktree to show. */
const LANE_PAGE_STATES = LANE_STATES.filter((state): state is Exclude<LaneState, "new"> => state !== "new");

/** How many run log rows the lanes page lists. */
export const RUN_LOG_LIMIT = 100;

/** Everything the lanes page shows: the lanes with a worktree to look after, the one run lock, and the runs that overlap `today`. */
export async function readLaneRows(db: Db, scope: Scope, today: DayBounds) {
  const overlapsToday = and(lt(laneRunLog.startedAt, today.end), or(isNull(laneRunLog.endedAt), gte(laneRunLog.endedAt, today.start)));
  const runsToday = db.select({ laneId: laneRunLog.laneId }).from(laneRunLog).where(overlapsToday);
  // No join: the lane and the project both have a "name" column, and D1 batch rows keyed by name would lose one and shift the rest.
  const [laneRows, projectRows, runnerRows, runRows, runLaneRows] = await db.batch([
    db
      .select({
        id: lanes.id,
        projectId: lanes.projectId,
        name: lanes.name,
        repo: lanes.repo,
        worktreePath: lanes.worktreePath,
        state: lanes.state,
        stateAt: lanes.stateAt,
        lastRunStartedAt: lastRunStartedAt(db),
        lastWipAt: lanes.lastWipAt,
        dirtyFiles: lanes.dirtyFiles,
        unpushedCommits: lanes.unpushedCommits,
        notes: lanes.notes,
      })
      .from(lanes)
      .where(and(inArray(lanes.state, LANE_PAGE_STATES), isNull(lanes.worktreeDeletedAt), inScope(scope, lanes.projectId))),
    db.select({ id: projects.id, name: projects.name, repo: projects.repo }).from(projects).where(inScope(scope, projects.id)),
    db.select({ laneId: runner.laneId, leaseExpiresAt: runner.leaseExpiresAt, blockedUntil: runner.blockedUntil }).from(runner).where(eq(runner.id, 1)),
    db
      .select({
        id: laneRunLog.id,
        laneId: laneRunLog.laneId,
        startedAt: laneRunLog.startedAt,
        endedAt: laneRunLog.endedAt,
        endReason: laneRunLog.endReason,
        model: laneRunLog.model,
        attempt: laneRunLog.attempt,
      })
      .from(laneRunLog)
      .where(and(overlapsToday, inArray(laneRunLog.laneId, db.select({ id: lanes.id }).from(lanes).where(inScope(scope, lanes.projectId)))))
      .orderBy(desc(laneRunLog.startedAt), desc(laneRunLog.id))
      .limit(RUN_LOG_LIMIT),
    // The run log names lanes the list above leaves out (new, or with the worktree deleted), so their names are read on their own.
    db
      .select({ id: lanes.id, name: lanes.name, projectId: lanes.projectId })
      .from(lanes)
      .where(and(inArray(lanes.id, runsToday), inScope(scope, lanes.projectId))),
  ]);
  const projectsById = new Map(projectRows.map((project) => [project.id, project]));
  const projectOf = (laneId: string, projectId: string) => {
    const project = projectsById.get(projectId);
    if (project === undefined) throw new Error(`Lane data is inconsistent: lane ${laneId} has no project`);
    return project;
  };
  const projectNameOf = (laneId: string, projectId: string) => projectOf(laneId, projectId).name;
  const withProject = laneRows.map(({ projectId, ...lane }) => {
    const project = projectOf(lane.id, projectId);
    return { ...lane, projectName: project.name, projectRepo: project.repo };
  });
  const runLanes = new Map(runLaneRows.map((lane) => [lane.id, lane]));
  const runLog = runRows.map((run) => {
    const lane = runLanes.get(run.laneId);
    if (lane === undefined) throw new Error(`Lane data is inconsistent: run ${run.id} has no lane`);
    return { ...run, laneName: lane.name, projectName: projectNameOf(lane.id, lane.projectId) };
  });
  return { lanes: withProject, runner: runnerRows[0] ?? null, runLog };
}

export type LaneRows = Awaited<ReturnType<typeof readLaneRows>>;
