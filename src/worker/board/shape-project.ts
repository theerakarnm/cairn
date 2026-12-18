import type { LaneState } from "../db/lane-states";
import type { LanePageRows, ProjectPageRows } from "../db/project-page";
import type { TaskStatus } from "../db/task-moves";
import { isFlagged } from "./shape-board";

type ItemRow = ProjectPageRows["backlogItems"][number];
type LaneRow = ProjectPageRows["lanes"][number];
type TaskRow = ProjectPageRows["tasks"][number];

/** What a link to a lane page needs: the slug, or the id of a lane that has none. */
export type LaneRef = { id: string; slug: string | null };

export type LaneSummary = LaneRef & {
  name: string;
  state: LaneState | null;
  isWaiting: boolean;
  /** Done tasks, out of the tasks that were not cancelled. */
  tasksDone: number;
  tasksTotal: number;
};

export type Feature = {
  id: string;
  title: string;
  column: ItemRow["column"];
  isWaiting: boolean;
  isDone: boolean;
  closedLanes: number;
  lanes: LaneSummary[];
};

export type WaitingCard =
  | { kind: "backlog_item"; id: string; title: string; reason: string }
  | { kind: "task"; id: string; title: string; reason: string; lane: LaneRef };

export type ProjectCounts = { queue: number; spec: number; inProgress: number; prOpen: number };

export type ProjectPage = {
  project: { id: string; name: string; slug: string };
  repos: string[];
  counts: ProjectCounts;
  lastActivityAt: number | null;
  waiting: WaitingCard[];
  features: Feature[];
  /** Lanes whose backlog item is not in this project's rows, kept so they cannot drop off the page. */
  unfiledLanes: LaneSummary[];
};

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function oldestFirst(a: { id: string; createdAt: number }, b: { id: string; createdAt: number }) {
  return a.createdAt - b.createdAt || compareText(a.id, b.id);
}

function isClosed(state: LaneState | null) {
  return state === "merged" || state === "dropped";
}

function flagReason(row: { id: string; flagReason: string | null }) {
  if (row.flagReason === null) throw new Error(`Project data is inconsistent: ${row.id} is flagged without a reason`);
  return row.flagReason;
}

function laneSummary(lane: LaneRow, laneTasks: readonly TaskRow[]): LaneSummary {
  const counted = laneTasks.filter((task) => task.status !== "cancelled");
  return {
    id: lane.id,
    slug: lane.slug,
    name: lane.name,
    state: lane.state,
    isWaiting: laneTasks.some(isFlagged),
    tasksDone: counted.filter((task) => task.status === "done").length,
    tasksTotal: counted.length,
  };
}

function feature(item: ItemRow, lanes: LaneSummary[]): Feature {
  const closedLanes = lanes.filter((lane) => isClosed(lane.state)).length;
  return {
    id: item.id,
    title: item.title,
    column: item.column,
    isWaiting: isFlagged(item) || lanes.some((lane) => lane.isWaiting),
    isDone: lanes.length > 0 && closedLanes === lanes.length,
    closedLanes,
    lanes,
  };
}

/** Lane repos, once each, in a fixed order. */
function projectRepos(lanes: readonly { repo: string | null }[]) {
  const repos = new Set(lanes.flatMap((lane) => (lane.repo === null ? [] : [lane.repo])));
  return [...repos].sort(compareText);
}

/** The board's own column counts for one project: an item with lanes has left queue and spec. */
function counts(rows: ProjectPageRows): ProjectCounts {
  const hasLanes = new Set(rows.lanes.map((lane) => lane.backlogItemId));
  const open = rows.backlogItems.filter((item) => !hasLanes.has(item.id));
  const withStatus = (status: TaskStatus) => rows.tasks.filter((task) => task.status === status).length;
  return {
    queue: open.filter((item) => item.column === "queue").length,
    spec: open.filter((item) => item.column === "spec").length,
    inProgress: withStatus("in_progress"),
    prOpen: withStatus("pr_open"),
  };
}

function lastActivityAt(rows: ProjectPageRows) {
  const times = [
    ...rows.backlogItems.map((item) => item.movedAt),
    ...rows.lanes.flatMap((lane) => [lane.stateAt, lane.lastWipAt]),
    ...rows.tasks.map((task) => task.movedAt),
  ].filter((time): time is number => time !== null);
  return times.length === 0 ? null : Math.max(...times);
}

function required<T>(found: T | undefined, what: string): T {
  if (found === undefined) throw new Error(`Project data is inconsistent: ${what} is missing`);
  return found;
}

/** Every flag up in the project, newest first. */
function waiting(rows: ProjectPageRows): WaitingCard[] {
  const lanesById = new Map(rows.lanes.map((lane) => [lane.id, lane]));
  const cards: { at: number; card: WaitingCard }[] = [];
  for (const item of rows.backlogItems) {
    if (item.flagRaisedAt === null) continue;
    cards.push({ at: item.flagRaisedAt, card: { kind: "backlog_item", id: item.id, title: item.title, reason: flagReason(item) } });
  }
  for (const task of rows.tasks) {
    if (task.flagRaisedAt === null) continue;
    const lane = required(lanesById.get(task.laneId), "a lane");
    cards.push({ at: task.flagRaisedAt, card: { kind: "task", id: task.id, title: task.title, reason: flagReason(task), lane: { id: lane.id, slug: lane.slug } } });
  }
  return cards.sort((a, b) => b.at - a.at || compareText(a.card.id, b.card.id)).map(({ card }) => card);
}

/** Turns the stored rows of one project into its page. Pure: no database, no clock. */
export function shapeProjectPage(rows: ProjectPageRows): ProjectPage {
  const lanes = [...rows.lanes]
    .sort(oldestFirst)
    .map((lane) => ({ itemId: lane.backlogItemId, summary: laneSummary(lane, rows.tasks.filter((task) => task.laneId === lane.id)) }));
  const itemIds = new Set(rows.backlogItems.map((item) => item.id));
  const lanesOf = (itemId: string) => lanes.filter((lane) => lane.itemId === itemId).map((lane) => lane.summary);
  return {
    project: rows.project,
    repos: projectRepos(rows.lanes),
    counts: counts(rows),
    lastActivityAt: lastActivityAt(rows),
    waiting: waiting(rows),
    features: [...rows.backlogItems].sort(oldestFirst).map((item) => feature(item, lanesOf(item.id))),
    unfiledLanes: lanes.filter((lane) => !itemIds.has(lane.itemId)).map((lane) => lane.summary),
  };
}

type LanePageLane = Omit<LanePageRows["lane"], "backlogItemId">;

export type LanePageTask = { id: string; title: string; status: TaskStatus; prUrl: string | null; isFlagged: boolean };

export type LanePage = {
  project: { name: string; slug: string };
  /** Null only when the lane's backlog item is missing from the rows. */
  feature: { id: string; title: string } | null;
  lane: LanePageLane & { isWaiting: boolean };
  tasks: LanePageTask[];
};

/** Turns the stored rows of one lane into its page. Pure: no database, no clock. */
export function shapeLanePage(rows: LanePageRows): LanePage {
  const { backlogItemId: _backlogItemId, ...lane } = rows.lane;
  const tasks = [...rows.tasks].sort(oldestFirst);
  return {
    project: { name: rows.project.name, slug: rows.project.slug },
    feature: rows.feature,
    lane: { ...lane, isWaiting: tasks.some(isFlagged) },
    tasks: tasks.map((task) => ({ id: task.id, title: task.title, status: task.status, prUrl: task.prUrl, isFlagged: isFlagged(task) })),
  };
}
