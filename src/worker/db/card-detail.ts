import { and, asc, eq } from "drizzle-orm";
import { backlogItems, lanes, projects, tasks } from "./schema";
import type { Db } from "./client";
import type { TaskStatus } from "./task-moves";
import { inScope, type Scope } from "./scope";

type FlagFields = { flagReason: string | null; flagChatUrl: string | null; flagRaisedAt: number | null };

/** The flag the board shows, or null. All three fields are set together, as the table checks. */
function flagOf({ flagReason, flagChatUrl, flagRaisedAt }: FlagFields) {
  if (flagReason === null || flagChatUrl === null || flagRaisedAt === null) return null;
  return { reason: flagReason, chatUrl: flagChatUrl };
}

export type ItemDetail = {
  id: string;
  projectName: string;
  title: string;
  column: "queue" | "spec";
  spec: string | null;
  chatUrl: string;
  flag: { reason: string; chatUrl: string } | null;
  laneNames: string[];
  createdAt: number;
  movedAt: number;
};

/** One backlog item with its spec text. Null when it is missing or out of scope. */
export async function readItemDetail(db: Db, scope: Scope, id: string): Promise<ItemDetail | null> {
  const [row] = await db
    .select({
      id: backlogItems.id,
      projectName: projects.name,
      title: backlogItems.title,
      column: backlogItems.column,
      spec: backlogItems.spec,
      chatUrl: backlogItems.chatUrl,
      flagReason: backlogItems.flagReason,
      flagChatUrl: backlogItems.flagChatUrl,
      flagRaisedAt: backlogItems.flagRaisedAt,
      createdAt: backlogItems.createdAt,
      movedAt: backlogItems.movedAt,
    })
    .from(backlogItems)
    .innerJoin(projects, eq(projects.id, backlogItems.projectId))
    .where(and(eq(backlogItems.id, id), inScope(scope, backlogItems.projectId)));
  if (!row) return null;

  // The board orders lane names by name then id, so a detail page reads the same.
  const laneRows = await db
    .select({ name: lanes.name })
    .from(lanes)
    .where(eq(lanes.backlogItemId, id))
    .orderBy(asc(lanes.name), asc(lanes.id));
  return {
    id: row.id,
    projectName: row.projectName,
    title: row.title,
    column: row.column,
    spec: row.spec,
    chatUrl: row.chatUrl,
    flag: flagOf(row),
    laneNames: laneRows.map((lane) => lane.name),
    createdAt: row.createdAt,
    movedAt: row.movedAt,
  };
}

export type TaskDetail = {
  id: string;
  projectName: string;
  title: string;
  status: TaskStatus;
  laneName: string;
  parent: { id: string; title: string; spec: string | null };
  chatUrl: string;
  prUrl: string | null;
  flag: { reason: string; chatUrl: string } | null;
  createdAt: number;
  movedAt: number;
  finishedAt: number | null;
};

/** One task with its lane and the parent item's spec, so the spec stays readable after the item leaves its column. Null when missing or out of scope. */
export async function readTaskDetail(db: Db, scope: Scope, id: string): Promise<TaskDetail | null> {
  const [row] = await db
    .select({
      id: tasks.id,
      projectName: projects.name,
      title: tasks.title,
      status: tasks.status,
      laneName: lanes.name,
      parentId: backlogItems.id,
      parentTitle: backlogItems.title,
      parentSpec: backlogItems.spec,
      chatUrl: tasks.chatUrl,
      prUrl: tasks.prUrl,
      flagReason: tasks.flagReason,
      flagChatUrl: tasks.flagChatUrl,
      flagRaisedAt: tasks.flagRaisedAt,
      createdAt: tasks.createdAt,
      movedAt: tasks.movedAt,
      finishedAt: tasks.finishedAt,
    })
    .from(tasks)
    .innerJoin(lanes, eq(lanes.id, tasks.laneId))
    .innerJoin(backlogItems, eq(backlogItems.id, lanes.backlogItemId))
    .innerJoin(projects, eq(projects.id, tasks.projectId))
    .where(and(eq(tasks.id, id), inScope(scope, tasks.projectId)));
  if (!row) return null;

  return {
    id: row.id,
    projectName: row.projectName,
    title: row.title,
    status: row.status,
    laneName: row.laneName,
    parent: { id: row.parentId, title: row.parentTitle, spec: row.parentSpec },
    chatUrl: row.chatUrl,
    prUrl: row.prUrl,
    flag: flagOf(row),
    createdAt: row.createdAt,
    movedAt: row.movedAt,
    finishedAt: row.finishedAt,
  };
}
