import type { BoardRows } from "../db/board";
import type { TaskStatus } from "../db/task-moves";

type ItemRow = BoardRows["backlogItems"][number];
type TaskRow = BoardRows["tasks"][number];
type LaneRow = BoardRows["lanes"][number];

export type BacklogCard = { id: string; title: string; chatUrl: string; isFlagged: boolean };
export type TaskCard = { id: string; title: string; backlogTitle: string; laneName: string; chatUrl: string; prUrl: string | null; isFlagged: boolean; worktreePath: string | null; checkpointAt: number | null };

export type ProjectRow = {
  id: string;
  name: string;
  queue: BacklogCard[];
  spec: BacklogCard[];
  inProgress: TaskCard[];
  prOpen: TaskCard[];
};

type FlagFields = { projectName: string; reason: string; chatUrl: string; flagChatUrl: string };
export type FlaggedCard =
  | ({ kind: "backlog_item"; id: string; title: string; status: ItemRow["column"]; hasLanes: boolean; laneNames: string[] } & FlagFields)
  | ({ kind: "task"; id: string; title: string; status: TaskStatus; laneName: string } & FlagFields);

export type DoneEntry = {
  id: string;
  title: string;
  projectName: string;
  backlogTitle: string;
  laneName: string;
  status: "done" | "cancelled";
  finishedAt: number;
  chatUrl: string;
  prUrl: string | null;
};

/** How many finished tasks the board lists; the rest are only counted. */
export const DONE_LIMIT = 50;

export type Board = { projects: ProjectRow[]; flagged: FlaggedCard[]; done: DoneEntry[]; doneTotal: number };

type Ranked = { id: string; at: number };

/** A backlog item or task waits on the owner while its flag is up. Every page that shows "waiting" asks this. */
export function isFlagged(row: { flagRaisedAt: number | null }) {
  return row.flagRaisedAt !== null;
}

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Newest first; equal times fall back to the id, so the order never depends on row order. */
function newestFirst(a: Ranked, b: Ranked) {
  return b.at - a.at || compareText(b.id, a.id);
}

function lookup<T extends { id: string }>(rows: readonly T[]) {
  return new Map(rows.map((row) => [row.id, row]));
}

function required<T>(found: T | undefined, what: string): T {
  if (found === undefined) throw new Error(`Board data is inconsistent: ${what} is missing`);
  return found;
}

type OpenColumn = "inProgress" | "prOpen" | "ended";

function columnOf(status: TaskStatus): OpenColumn {
  switch (status) {
    case "in_progress":
      return "inProgress";
    case "pr_open":
      return "prOpen";
    case "done":
    case "cancelled":
      return "ended";
  }
}

function taskCards(placed: readonly { task: TaskRow; backlogItem: ItemRow; lane: LaneRow }[]): TaskCard[] {
  return [...placed]
    .sort((a, b) => newestFirst({ id: a.task.id, at: a.task.movedAt }, { id: b.task.id, at: b.task.movedAt }))
    .map(({ task, backlogItem, lane }) => ({
      id: task.id,
      title: task.title,
      backlogTitle: backlogItem.title,
      laneName: lane.name,
      chatUrl: task.chatUrl,
      prUrl: task.prUrl,
      isFlagged: isFlagged(task),
      worktreePath: lane.worktreePath,
      checkpointAt: lane.lastWipAt,
    }));
}

function backlogCards(items: readonly ItemRow[], column: ItemRow["column"], hasLanes: ReadonlySet<string>): BacklogCard[] {
  return items
    .filter((entry) => entry.column === column && !hasLanes.has(entry.id))
    .sort((a, b) => newestFirst({ id: a.id, at: a.movedAt }, { id: b.id, at: b.movedAt }))
    .map((entry) => ({ id: entry.id, title: entry.title, chatUrl: entry.chatUrl, isFlagged: isFlagged(entry) }));
}

type Ctx = {
  laneNamesByItem: Map<string, string[]>;
  projectNames: Map<string, string>;
  lanes: Map<string, LaneRow>;
  items: Map<string, ItemRow>;
};

function flaggedCards(rows: BoardRows, ctx: Ctx, hasLanes: ReadonlySet<string>) {
  const cards: (Ranked & { card: FlaggedCard })[] = [];
  for (const entry of rows.backlogItems) {
    if (entry.flagRaisedAt === null || entry.flagReason === null || entry.flagChatUrl === null) continue;
    const fields = { projectName: required(ctx.projectNames.get(entry.projectId), "a project"), reason: entry.flagReason, chatUrl: entry.chatUrl, flagChatUrl: entry.flagChatUrl };
    const laneNames = ctx.laneNamesByItem.get(entry.id) ?? [];
    cards.push({ id: entry.id, at: entry.flagRaisedAt, card: { kind: "backlog_item", id: entry.id, title: entry.title, status: entry.column, hasLanes: hasLanes.has(entry.id), laneNames, ...fields } });
  }
  for (const entry of rows.tasks) {
    if (entry.flagRaisedAt === null || entry.flagReason === null || entry.flagChatUrl === null) continue;
    const fields = { projectName: required(ctx.projectNames.get(entry.projectId), "a project"), reason: entry.flagReason, chatUrl: entry.chatUrl, flagChatUrl: entry.flagChatUrl };
    const laneName = required(ctx.lanes.get(entry.laneId), "a lane").name;
    cards.push({ id: entry.id, at: entry.flagRaisedAt, card: { kind: "task", id: entry.id, title: entry.title, status: entry.status, laneName, ...fields } });
  }
  return cards.sort(newestFirst).map(({ card }) => card);
}

/** All finished tasks, newest first. */
function doneEntries(rows: BoardRows, ctx: Ctx): DoneEntry[] {
  const entries: (Ranked & { entry: DoneEntry })[] = [];
  for (const task of rows.tasks) {
    if (task.status !== "done" && task.status !== "cancelled") continue;
    const lane = required(ctx.lanes.get(task.laneId), "a lane");
    const finishedAt = required(task.finishedAt ?? undefined, "a finish time");
    const entry: DoneEntry = {
      id: task.id,
      title: task.title,
      projectName: required(ctx.projectNames.get(task.projectId), "a project"),
      backlogTitle: required(ctx.items.get(lane.backlogItemId), "a backlog item").title,
      laneName: lane.name,
      status: task.status,
      finishedAt,
      chatUrl: task.chatUrl,
      prUrl: task.prUrl,
    };
    entries.push({ id: task.id, at: finishedAt, entry });
  }
  return entries.sort(newestFirst).map(({ entry }) => entry);
}

function projectRow(project: BoardRows["projects"][number], rows: BoardRows, ctx: Ctx, hasLanes: ReadonlySet<string>): ProjectRow {
  const items = rows.backlogItems.filter((entry) => entry.projectId === project.id);
  const placed: Record<OpenColumn, { task: TaskRow; backlogItem: ItemRow; lane: LaneRow }[]> = { inProgress: [], prOpen: [], ended: [] };
  for (const task of rows.tasks) {
    if (task.projectId !== project.id) continue;
    const lane = required(ctx.lanes.get(task.laneId), "a lane");
    placed[columnOf(task.status)].push({ task, backlogItem: required(ctx.items.get(lane.backlogItemId), "a backlog item"), lane });
  }
  return {
    id: project.id,
    name: project.name,
    queue: backlogCards(items, "queue", hasLanes),
    spec: backlogCards(items, "spec", hasLanes),
    inProgress: taskCards(placed.inProgress),
    prOpen: taskCards(placed.prOpen),
  };
}

/** Turns the stored rows into what the board shows. Pure: no database, no clock. */
export function shapeBoard(rows: BoardRows): Board {
  // Spec: an item with lanes leaves queue and spec and survives only as its tasks' label. With no open task it is on the board nowhere, unless flagged.
  const hasLanes = new Set(rows.lanes.map((lane) => lane.backlogItemId));
  const laneNamesByItem = new Map<string, string[]>();
  for (const lane of [...rows.lanes].sort((a, b) => compareText(a.name, b.name) || compareText(a.id, b.id))) laneNamesByItem.set(lane.backlogItemId, [...(laneNamesByItem.get(lane.backlogItemId) ?? []), lane.name]);
  const ctx: Ctx = { laneNamesByItem, projectNames: new Map(rows.projects.map((project) => [project.id, project.name])), lanes: lookup(rows.lanes), items: lookup(rows.backlogItems) };
  const projects = [...rows.projects].sort((a, b) => compareText(a.name, b.name) || compareText(a.id, b.id));
  const done = doneEntries(rows, ctx);
  return {
    projects: projects.map((project) => projectRow(project, rows, ctx, hasLanes)),
    flagged: flaggedCards(rows, ctx, hasLanes),
    done: done.slice(0, DONE_LIMIT),
    doneTotal: done.length,
  };
}
