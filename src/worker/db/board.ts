import { backlogItems, lanes, projects, tasks } from "./schema";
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
    db.select({ id: lanes.id, backlogItemId: lanes.backlogItemId, name: lanes.name }).from(lanes).where(inScope(scope, lanes.projectId)),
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
