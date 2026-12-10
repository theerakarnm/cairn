import { LANE_STATES, type LaneState } from "./lane-states";
import { backlogItems, lanes, projects, runner, tasks } from "./schema";
import { eq, and, inArray, isNull } from "drizzle-orm";
import type { Db } from "./client";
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

/** Everything the lanes page shows: the lanes with a worktree to look after, and the one run lock. */
export async function readLaneRows(db: Db, scope: Scope) {
  // No join: the lane and the project both have a "name" column, and D1 batch rows keyed by name would lose one and shift the rest.
  const [laneRows, projectRows, runnerRows] = await db.batch([
    db
      .select({
        id: lanes.id,
        projectId: lanes.projectId,
        name: lanes.name,
        repo: lanes.repo,
        worktreePath: lanes.worktreePath,
        state: lanes.state,
        stateAt: lanes.stateAt,
        lastWipAt: lanes.lastWipAt,
        dirtyFiles: lanes.dirtyFiles,
        unpushedCommits: lanes.unpushedCommits,
        notes: lanes.notes,
      })
      .from(lanes)
      .where(and(inArray(lanes.state, LANE_PAGE_STATES), isNull(lanes.worktreeDeletedAt), inScope(scope, lanes.projectId))),
    db.select({ id: projects.id, name: projects.name }).from(projects).where(inScope(scope, projects.id)),
    db.select({ laneId: runner.laneId, leaseExpiresAt: runner.leaseExpiresAt, blockedUntil: runner.blockedUntil }).from(runner).where(eq(runner.id, 1)),
  ]);
  const projectNames = new Map(projectRows.map((project) => [project.id, project.name]));
  const withProject = laneRows.flatMap(({ projectId, ...lane }) => {
    const projectName = projectNames.get(projectId);
    if (projectName === undefined) throw new Error(`Lane data is inconsistent: lane ${lane.id} has no project`);
    return [{ ...lane, projectName }];
  });
  return { lanes: withProject, runner: runnerRows[0] ?? null };
}

export type LaneRows = Awaited<ReturnType<typeof readLaneRows>>;
