import { lanePath, projectPath, taskPath } from "../../shared/app-paths";
import type { OverviewRows } from "../db/overview";
import { bangkokDayBounds, bangkokLastDays } from "./bangkok-day";
import { isFlagged } from "./shape-board";
import { isStale } from "./shape-lanes";

type ProjectRow = OverviewRows["projects"][number];
type ItemRow = OverviewRows["backlogItems"][number];
type LaneRow = OverviewRows["lanes"][number];
type TaskRow = OverviewRows["tasks"][number];

/** How many Bangkok days, today included, `doneRecent` covers. */
export const DONE_RECENT_DAYS = 30;

export type OverviewItem = { id: string; kind: "backlog_item" | "task"; title: string; isFlagged: boolean; isStale: boolean; path: string };

export type OverviewProject = {
  slug: string;
  name: string;
  /** The project's own repo, or without one its lanes' repos. */
  repos: string[];
  counts: { queue: number; spec: number; doing: number; pr: number };
  /** Every item, newest move first; the client filters and caps. */
  items: { queue: OverviewItem[]; spec: OverviewItem[]; doing: OverviewItem[]; pr: OverviewItem[] };
  flagCount: number;
  hasPaused: boolean;
  hasStale: boolean;
  isRunning: boolean;
  hasOpenPr: boolean;
  lastActivityAt: number | null;
  path: string;
};

export type OverviewWaiting = {
  kind: "backlog_item" | "task";
  id: string;
  title: string;
  reason: string;
  flaggedAt: number;
  projectSlug: string;
  projectName: string;
  laneName: string | null;
  chatUrl: string;
  flagChatUrl: string;
  path: string;
};

export type OverviewRunning = {
  laneId: string;
  laneName: string;
  projectSlug: string;
  projectName: string;
  repo: string | null;
  model: string | null;
  attempt: number | null;
  startedAt: number | null;
  leaseExpiresAt: number;
  path: string;
};

export type OverviewPaused = {
  laneId: string;
  laneName: string;
  projectSlug: string;
  projectName: string;
  repo: string | null;
  lastCheckpointAt: number | null;
  resumeAfter: number | null;
  path: string;
};

export type OverviewResponse = {
  now: number;
  projects: OverviewProject[];
  waiting: OverviewWaiting[];
  running: OverviewRunning | null;
  paused: OverviewPaused[];
  doneRecent: { projectSlug: string; finishedAt: number }[];
  doneToday: number;
};

type Ctx = {
  projects: Map<string, ProjectRow>;
  lanes: Map<string, LaneRow>;
  staleLanes: Set<string>;
};

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Newest first; equal times fall back to the id, so the order never depends on row order. */
function newestFirst(a: { id: string; at: number }, b: { id: string; at: number }) {
  return b.at - a.at || compareText(b.id, a.id);
}

function required<T>(found: T | undefined | null, what: string): T {
  if (found === undefined || found === null) throw new Error(`Overview data is inconsistent: ${what} is missing`);
  return found;
}

function itemCard(item: ItemRow, project: ProjectRow): OverviewItem {
  return { id: item.id, kind: "backlog_item", title: item.title, isFlagged: isFlagged(item), isStale: false, path: projectPath(project.slug) };
}

function taskCard(task: TaskRow, project: ProjectRow, ctx: Ctx): OverviewItem {
  const lane = required(ctx.lanes.get(task.laneId), "a lane");
  return { id: task.id, kind: "task", title: task.title, isFlagged: isFlagged(task), isStale: ctx.staleLanes.has(lane.id), path: taskPath(project.slug, lane, task.id) };
}

function byMove<T extends { id: string; movedAt: number }>(rows: readonly T[]) {
  return [...rows].sort((a, b) => newestFirst({ id: a.id, at: a.movedAt }, { id: b.id, at: b.movedAt }));
}

/** What a lane shows as its repo: the project's own, else the one the lane stores. */
function laneRepo(lane: LaneRow, project: ProjectRow) {
  return project.repo ?? lane.repo;
}

function projectRepos(project: ProjectRow, lanes: readonly LaneRow[]) {
  if (project.repo !== null) return [project.repo];
  return [...new Set(lanes.flatMap((lane) => (lane.repo === null ? [] : [lane.repo])))].sort(compareText);
}

function lastActivityAt(items: readonly ItemRow[], lanes: readonly LaneRow[], lastTaskMove: number | null) {
  const times = [...items.map((item) => item.movedAt), ...lanes.flatMap((lane) => [lane.stateAt, lane.lastWipAt]), lastTaskMove].filter(
    (time): time is number => time !== null,
  );
  return times.length === 0 ? null : Math.max(...times);
}

function overviewProject(project: ProjectRow, rows: OverviewRows, ctx: Ctx): OverviewProject {
  const items = rows.backlogItems.filter((item) => item.projectId === project.id);
  const lanes = rows.lanes.filter((lane) => lane.projectId === project.id);
  const tasks = rows.tasks.filter((task) => task.projectId === project.id);
  // Like the board: an item with lanes has left queue and spec.
  const hasLanes = new Set(lanes.map((lane) => lane.backlogItemId));
  const open = items.filter((item) => !hasLanes.has(item.id));
  const column = (name: ItemRow["column"]) => byMove(open.filter((item) => item.column === name)).map((item) => itemCard(item, project));
  const withStatus = (status: TaskRow["status"]) => byMove(tasks.filter((task) => task.status === status)).map((task) => taskCard(task, project, ctx));
  const queue = column("queue");
  const spec = column("spec");
  const doing = withStatus("in_progress");
  const pr = withStatus("pr_open");
  const lastTaskMove = rows.lastTaskMoves.find((row) => row.projectId === project.id)?.movedAt ?? null;
  return {
    slug: project.slug,
    name: project.name,
    repos: projectRepos(project, lanes),
    counts: { queue: queue.length, spec: spec.length, doing: doing.length, pr: pr.length },
    items: { queue, spec, doing, pr },
    flagCount: items.filter(isFlagged).length + tasks.filter(isFlagged).length,
    hasPaused: lanes.some((lane) => lane.state === "paused_usage_limit"),
    hasStale: lanes.some((lane) => ctx.staleLanes.has(lane.id)),
    isRunning: lanes.some((lane) => lane.state === "running"),
    hasOpenPr: pr.length > 0,
    lastActivityAt: lastActivityAt(items, lanes, lastTaskMove),
    path: projectPath(project.slug),
  };
}

/** Every flag up, newest first. */
function waiting(rows: OverviewRows, ctx: Ctx): OverviewWaiting[] {
  const cards: { id: string; at: number; card: OverviewWaiting }[] = [];
  const flagged = (row: { id: string; title: string; chatUrl: string; flagReason: string | null; flagChatUrl: string | null; flagRaisedAt: number | null }) => ({
    id: row.id,
    title: row.title,
    reason: required(row.flagReason, "a flag reason"),
    flaggedAt: required(row.flagRaisedAt, "a flag time"),
    chatUrl: row.chatUrl,
    flagChatUrl: required(row.flagChatUrl, "a flag chat link"),
  });
  for (const item of rows.backlogItems) {
    if (!isFlagged(item)) continue;
    const project = required(ctx.projects.get(item.projectId), "a project");
    const card: OverviewWaiting = { kind: "backlog_item", ...flagged(item), projectSlug: project.slug, projectName: project.name, laneName: null, path: projectPath(project.slug) };
    cards.push({ id: card.id, at: card.flaggedAt, card });
  }
  for (const task of rows.tasks) {
    if (!isFlagged(task)) continue;
    const project = required(ctx.projects.get(task.projectId), "a project");
    const lane = required(ctx.lanes.get(task.laneId), "a lane");
    const card: OverviewWaiting = {
      kind: "task",
      ...flagged(task),
      projectSlug: project.slug,
      projectName: project.name,
      laneName: lane.name,
      path: taskPath(project.slug, lane, task.id),
    };
    cards.push({ id: card.id, at: card.flaggedAt, card });
  }
  return cards.sort(newestFirst).map(({ card }) => card);
}

/** The lane holding a live lease, like the lanes page banner. Its model, attempt and start come from its open run. */
function running(rows: OverviewRows, ctx: Ctx, now: number): OverviewRunning | null {
  const { runner } = rows;
  if (runner?.laneId == null || runner.leaseExpiresAt === null || runner.leaseExpiresAt <= now) return null;
  const lane = required(ctx.lanes.get(runner.laneId), "the lane holding the run lock");
  const project = required(ctx.projects.get(lane.projectId), "a project");
  const run = rows.openRuns.find((entry) => entry.laneId === lane.id);
  return {
    laneId: lane.id,
    laneName: lane.name,
    projectSlug: project.slug,
    projectName: project.name,
    repo: laneRepo(lane, project),
    model: run?.model ?? null,
    attempt: run?.attempt ?? null,
    startedAt: run?.startedAt ?? null,
    leaseExpiresAt: runner.leaseExpiresAt,
    path: lanePath(project.slug, lane),
  };
}

function paused(rows: OverviewRows, ctx: Ctx, now: number): OverviewPaused[] {
  const blockedUntil = rows.runner?.blockedUntil ?? null;
  const resumeAfter = blockedUntil !== null && blockedUntil > now ? blockedUntil : null;
  return rows.lanes
    .filter((lane) => lane.state === "paused_usage_limit")
    .map((lane) => ({ lane, at: required(lane.stateAt, "a lane state time") }))
    .sort((a, b) => newestFirst({ id: a.lane.id, at: a.at }, { id: b.lane.id, at: b.at }))
    .map(({ lane }) => {
      const project = required(ctx.projects.get(lane.projectId), "a project");
      return {
        laneId: lane.id,
        laneName: lane.name,
        projectSlug: project.slug,
        projectName: project.name,
        repo: laneRepo(lane, project),
        lastCheckpointAt: lane.lastWipAt,
        resumeAfter,
        path: lanePath(project.slug, lane),
      };
    });
}

/** Turns the stored rows into the overview. Pure: the caller gives the clock. */
export function shapeOverview(rows: OverviewRows, now: number): OverviewResponse {
  const ctx: Ctx = {
    projects: new Map(rows.projects.map((project) => [project.id, project])),
    lanes: new Map(rows.lanes.map((lane) => [lane.id, lane])),
    staleLanes: new Set(rows.lanes.filter((lane) => isStale(lane, rows.runner, now)).map((lane) => lane.id)),
  };
  const recent = bangkokLastDays(now, DONE_RECENT_DAYS);
  const today = bangkokDayBounds(now);
  const done = rows.done.map((task) => ({ projectId: task.projectId, finishedAt: required(task.finishedAt, "a finish time") }));
  return {
    now,
    projects: [...rows.projects].sort((a, b) => compareText(a.name, b.name) || compareText(a.id, b.id)).map((project) => overviewProject(project, rows, ctx)),
    waiting: waiting(rows, ctx),
    running: running(rows, ctx, now),
    paused: paused(rows, ctx, now),
    doneRecent: done
      .filter((task) => task.finishedAt >= recent.start && task.finishedAt < recent.end)
      .sort((a, b) => b.finishedAt - a.finishedAt)
      .map((task) => ({ projectSlug: required(ctx.projects.get(task.projectId), "a project").slug, finishedAt: task.finishedAt })),
    doneToday: done.filter((task) => task.finishedAt >= today.start && task.finishedAt < today.end).length,
  };
}
