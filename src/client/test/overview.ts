import type { OverviewItem, OverviewPaused, OverviewProject, OverviewResponse, OverviewRunning, OverviewWaiting } from "../../worker/board/shape-overview";
import { answer } from "./fake-api";

/** 2023-11-14T22:13:20Z, which is 15 Nov 2023 05:13 in Bangkok. */
export const NOW = 1_700_000_000_000;
const MINUTE = 60_000;

export const overviewItem = (id: string, over: Partial<OverviewItem> = {}): OverviewItem => ({
  id,
  kind: "task",
  title: `Item ${id}`,
  isFlagged: false,
  isStale: false,
  path: `/p/proj/l/lane/t/${id}`,
  ...over,
});

export const overviewProject = (slug: string, over: Partial<OverviewProject> = {}): OverviewProject => ({
  slug,
  name: `Project ${slug}`,
  repos: [`acme/${slug}`],
  counts: { queue: 0, spec: 0, doing: 0, pr: 0 },
  items: { queue: [], spec: [], doing: [], pr: [] },
  flagCount: 0,
  hasPaused: false,
  hasStale: false,
  isRunning: false,
  hasOpenPr: false,
  lastActivityAt: NOW - 12 * MINUTE,
  path: `/p/${slug}`,
  ...over,
});

/** A project whose counts follow the items it is given. */
export function projectWithItems(slug: string, items: Partial<OverviewProject["items"]>, over: Partial<OverviewProject> = {}) {
  const all = { queue: [], spec: [], doing: [], pr: [], ...items };
  const counts = { queue: all.queue.length, spec: all.spec.length, doing: all.doing.length, pr: all.pr.length };
  return overviewProject(slug, { items: all, counts, hasOpenPr: counts.pr > 0, ...over });
}

export const waitingCard = (id: string, over: Partial<OverviewWaiting> = {}): OverviewWaiting => ({
  kind: "task",
  id,
  title: `Flagged ${id}`,
  reason: `Reason ${id}`,
  flaggedAt: NOW - 2 * 60 * MINUTE,
  projectSlug: "proj",
  projectName: "Project proj",
  laneName: `lane-${id}`,
  chatUrl: `https://chat.example.com/${id}`,
  flagChatUrl: `https://chat.example.com/desk-${id}`,
  path: `/p/proj/l/lane/t/${id}`,
  ...over,
});

export const runningLane = (over: Partial<OverviewRunning> = {}): OverviewRunning => ({
  laneId: "run1",
  laneName: "secretary-live cutover",
  projectSlug: "ynw",
  projectName: "YNW",
  repo: "acme/ynw",
  model: "Opus",
  attempt: 3,
  startedAt: NOW - 30 * MINUTE,
  leaseExpiresAt: NOW + 42 * MINUTE,
  path: "/p/ynw/l/secretary-live",
  ...over,
});

export const pausedLane = (id: string, over: Partial<OverviewPaused> = {}): OverviewPaused => ({
  laneId: id,
  laneName: `Paused ${id}`,
  projectSlug: "audimed",
  projectName: "Audimed",
  repo: "acme/audimed",
  lastCheckpointAt: NOW - 45 * MINUTE,
  resumeAfter: NOW + 60 * MINUTE,
  path: `/p/audimed/l/${id}`,
  ...over,
});

export const emptyOverview = (over: Partial<OverviewResponse> = {}): OverviewResponse => ({
  now: NOW,
  projects: [],
  waiting: [],
  running: null,
  paused: [],
  doneRecent: [],
  doneToday: 0,
  ...over,
});

export function answerOverview(over: Partial<OverviewResponse>) {
  answer("GET /api/overview", emptyOverview(over));
}
