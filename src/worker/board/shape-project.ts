import type { EventActorRole } from "../../shared/writer-roles";
import type { LaneState } from "../db/lane-states";
import type { LanePageRows, ProjectPageRows, TaskPageRows } from "../db/project-page";
import type { TaskEventKind, TaskStatus } from "../db/task-moves";
import { isFlagged } from "./shape-board";
import { isStale } from "./shape-lanes";

type ItemRow = ProjectPageRows["backlogItems"][number];
type LaneRow = ProjectPageRows["lanes"][number];
type TaskRow = ProjectPageRows["tasks"][number];

/** What a link to a lane page needs: the slug, or the id of a lane that has none. */
export type LaneRef = { id: string; slug: string | null };

export type LaneSummary = LaneRef & {
  name: string;
  state: LaneState | null;
  isWaiting: boolean;
  isStale: boolean;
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
  /** Any of its lanes is stale. */
  hasStale: boolean;
  closedLanes: number;
  lanes: LaneSummary[];
};

export type WaitingCard =
  | { kind: "backlog_item"; id: string; title: string; reason: string }
  | { kind: "task"; id: string; title: string; reason: string; lane: LaneRef };

export type ProjectCounts = { queue: number; spec: number; inProgress: number; prOpen: number };

export type ProjectPage = {
  project: { id: string; name: string; slug: string };
  /** The project's own repo, or without one its lanes' repos. */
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

function laneSummary(lane: LaneRow, laneTasks: readonly TaskRow[], runner: ProjectPageRows["runner"], now: number): LaneSummary {
  const counted = laneTasks.filter((task) => task.status !== "cancelled");
  return {
    id: lane.id,
    slug: lane.slug,
    name: lane.name,
    state: lane.state,
    isWaiting: laneTasks.some(isFlagged),
    isStale: isStale(lane, runner, now),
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
    hasStale: lanes.some((lane) => lane.isStale),
    closedLanes,
    lanes,
  };
}

/** The project's own repo; without one, its lanes' repos, once each, in a fixed order. */
function projectRepos(project: ProjectPageRows["project"], lanes: readonly { repo: string | null }[]) {
  if (project.repo !== null) return [project.repo];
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

/** Turns the stored rows of one project into its page. Pure: the caller gives the clock. */
export function shapeProjectPage(rows: ProjectPageRows, now: number): ProjectPage {
  const lanes = [...rows.lanes]
    .sort(oldestFirst)
    .map((lane) => ({ itemId: lane.backlogItemId, summary: laneSummary(lane, rows.tasks.filter((task) => task.laneId === lane.id), rows.runner, now) }));
  const itemIds = new Set(rows.backlogItems.map((item) => item.id));
  const lanesOf = (itemId: string) => lanes.filter((lane) => lane.itemId === itemId).map((lane) => lane.summary);
  return {
    project: { id: rows.project.id, name: rows.project.name, slug: rows.project.slug },
    repos: projectRepos(rows.project, rows.lanes),
    counts: counts(rows),
    lastActivityAt: lastActivityAt(rows),
    waiting: waiting(rows),
    features: [...rows.backlogItems].sort(oldestFirst).map((item) => feature(item, lanesOf(item.id))),
    unfiledLanes: lanes.filter((lane) => !itemIds.has(lane.itemId)).map((lane) => lane.summary),
  };
}

type LanePageLane = Omit<LanePageRows["lane"], "backlogItemId" | "stateAt" | "lastRunStartedAt">;

export type ChecklistProgress = { done: number; total: number };

export type LanePageTask = { id: string; title: string; status: TaskStatus; prUrl: string | null; isFlagged: boolean; checklist: ChecklistProgress };

export type LanePage = {
  project: { name: string; slug: string };
  /** Null only when the lane's backlog item is missing from the rows. */
  feature: { id: string; title: string } | null;
  lane: LanePageLane & { isWaiting: boolean; isStale: boolean };
  tasks: LanePageTask[];
};

/** Turns the stored rows of one lane into its page. Pure: the caller gives the clock. */
export function shapeLanePage(rows: LanePageRows, now: number): LanePage {
  const { backlogItemId: _backlogItemId, stateAt: _stateAt, lastRunStartedAt: _lastRunStartedAt, ...lane } = rows.lane;
  const tasks = [...rows.tasks].sort(oldestFirst);
  const checklists = new Map(rows.checklists.map(({ taskId, done, total }) => [taskId, { done, total }]));
  return {
    project: { name: rows.project.name, slug: rows.project.slug },
    feature: rows.feature,
    lane: { ...lane, isWaiting: tasks.some(isFlagged), isStale: isStale(rows.lane, rows.runner, now) },
    tasks: tasks.map((task) => ({
      id: task.id,
      title: task.title,
      status: task.status,
      prUrl: task.prUrl,
      isFlagged: isFlagged(task),
      checklist: checklists.get(task.id) ?? { done: 0, total: 0 },
    })),
  };
}

/** `actorRole` is who wrote the event ("github" for the webhook); null for an entry made from the task's stored times or its flag. */
export type TimelineEntry = { kind: TaskEventKind | "flag_raised"; at: number; actorRole: EventActorRole | null };

export type TaskPage = {
  project: { id: string; name: string; slug: string };
  /** Null only when the lane's backlog item is missing from the rows. */
  feature: { id: string; title: string } | null;
  lane: LaneRef & { name: string };
  repo: string | null;
  task: {
    id: string;
    title: string;
    status: TaskStatus;
    description: string | null;
    prUrl: string | null;
    chatUrl: string;
    isFlagged: boolean;
    flag: { reason: string; raisedAt: number } | null;
    createdAt: number;
    finishedAt: number | null;
  };
  /** In position order; `doneAt` is when the item was ticked. */
  checklist: { id: string; text: string; doneAt: number | null }[];
  timeline: TimelineEntry[];
};

const hasEvent = (events: readonly TimelineEntry[], kind: TaskEventKind) => events.some((event) => event.kind === kind);

// A task made before events existed has no event for its creation or its last move; its stored times stand in for them.
function legacyCreated(task: TaskPageRows["task"], events: readonly TimelineEntry[]): TimelineEntry[] {
  return hasEvent(events, "created") ? [] : [{ kind: "created", at: task.createdAt, actorRole: null }];
}

function legacyMove(task: TaskPageRows["task"], events: readonly TimelineEntry[]): TimelineEntry[] {
  if (task.status === "pr_open" && !hasEvent(events, "pr_opened")) return [{ kind: "pr_opened", at: task.movedAt, actorRole: null }];
  if (task.finishedAt === null) return [];
  if (task.status === "done" && !hasEvent(events, "finished")) return [{ kind: "finished", at: task.finishedAt, actorRole: null }];
  if (task.status === "cancelled" && !hasEvent(events, "cancelled")) return [{ kind: "cancelled", at: task.finishedAt, actorRole: null }];
  return [];
}

/** Turns the stored rows of one task into its page. Pure: no database, no clock. */
export function shapeTaskPage(rows: TaskPageRows): TaskPage {
  const { task } = rows;
  const events = rows.events.map(({ kind, at, actorRole }) => ({ kind, at, actorRole }));
  const flag = task.flagRaisedAt === null ? null : { reason: flagReason(task), raisedAt: task.flagRaisedAt };
  const flagEntries: TimelineEntry[] = flag === null ? [] : [{ kind: "flag_raised", at: flag.raisedAt, actorRole: null }];
  // The sort is stable, so equal times keep this order: creation, then events as written, then the rest.
  const timeline = [...legacyCreated(task, events), ...events, ...legacyMove(task, events), ...flagEntries].sort((a, b) => a.at - b.at);
  return {
    project: { id: rows.project.id, name: rows.project.name, slug: rows.project.slug },
    feature: rows.feature,
    lane: { id: rows.lane.id, slug: rows.lane.slug, name: rows.lane.name },
    repo: rows.lane.repo,
    task: {
      id: task.id,
      title: task.title,
      status: task.status,
      description: task.description,
      prUrl: task.prUrl,
      chatUrl: task.chatUrl,
      isFlagged: isFlagged(task),
      flag,
      createdAt: task.createdAt,
      finishedAt: task.finishedAt,
    },
    checklist: rows.checklist,
    timeline,
  };
}
