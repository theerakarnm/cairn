import type { OverviewProject, OverviewResponse } from "../../worker/board/shape-overview";

export const STATUS_FILTERS = ["flag", "run", "limit", "stale", "pr"] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];

export const DONE_WINDOWS = [1, 7, 30] as const;
export type DoneWindow = (typeof DONE_WINDOWS)[number];

export type OverviewFilters = {
  status: StatusFilter | null;
  focus: boolean;
  q: string;
  project: string;
  repo: string;
  done: DoneWindow;
};

const DEFAULT_DONE: DoneWindow = 7;

/** Reads the filters from the address; anything unknown falls back to its default. */
export function parseFilters(params: URLSearchParams): OverviewFilters {
  const status = STATUS_FILTERS.find((name) => name === params.get("s")) ?? null;
  const done = DONE_WINDOWS.find((days) => String(days) === params.get("done")) ?? DEFAULT_DONE;
  return {
    status,
    focus: params.get("focus") === "1",
    q: params.get("q") ?? "",
    project: params.get("project") ?? "",
    repo: params.get("repo") ?? "",
    done,
  };
}

/** The address query for these filters; defaults are left out, so the plain overview has no query. */
export function serializeFilters(filters: OverviewFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.status !== null) params.set("s", filters.status);
  if (filters.focus) params.set("focus", "1");
  if (filters.q !== "") params.set("q", filters.q);
  if (filters.project !== "") params.set("project", filters.project);
  if (filters.repo !== "") params.set("repo", filters.repo);
  if (filters.done !== DEFAULT_DONE) params.set("done", String(filters.done));
  return params;
}

const STATUS_TESTS: Record<StatusFilter, (project: OverviewProject) => boolean> = {
  flag: (project) => project.flagCount > 0,
  run: (project) => project.isRunning,
  limit: (project) => project.hasPaused,
  stale: (project) => project.hasStale,
  pr: (project) => project.hasOpenPr,
};

/** What the owner has to look at: a flag, a paused lane or a stale lane. An open PR or a run alone is not. */
export function needsAttention(project: OverviewProject) {
  return project.flagCount > 0 || project.hasPaused || project.hasStale;
}

/** How many projects each status tile stands for. */
export function tileCounts(projects: readonly OverviewProject[]): Record<StatusFilter, number> {
  const count = (status: StatusFilter) => projects.filter(STATUS_TESTS[status]).length;
  return { flag: count("flag"), run: count("run"), limit: count("limit"), stale: count("stale"), pr: count("pr") };
}

function matchesText(project: OverviewProject, needle: string) {
  const titles = Object.values(project.items).flatMap((items) => items.map((item) => item.title));
  return [project.name, ...project.repos, ...titles].some((text) => text.toLowerCase().includes(needle));
}

/** True when the address narrows the projects. The done window only changes a count, so it is not a filter. */
export function hasActiveFilters(filters: OverviewFilters) {
  return filters.status !== null || filters.focus || filters.q !== "" || filters.project !== "" || filters.repo !== "";
}

export function filterProjects(projects: readonly OverviewProject[], filters: OverviewFilters) {
  const needle = filters.q.trim().toLowerCase();
  return projects.filter(
    (project) =>
      (filters.status === null || STATUS_TESTS[filters.status](project)) &&
      (!filters.focus || needsAttention(project)) &&
      (needle === "" || matchesText(project, needle)) &&
      (filters.project === "" || project.slug === filters.project) &&
      (filters.repo === "" || project.repos.includes(filters.repo)),
  );
}

const DAY_MS = 24 * 60 * 60 * 1000;
const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;

/** Finished tasks in the last `days` Bangkok days, today included, for one project or all. */
export function doneCount(overview: OverviewResponse, days: DoneWindow, projectSlug: string) {
  const startOfToday = Math.floor((overview.now + BANGKOK_OFFSET_MS) / DAY_MS) * DAY_MS - BANGKOK_OFFSET_MS;
  const since = startOfToday - (days - 1) * DAY_MS;
  return overview.doneRecent.filter((task) => task.finishedAt >= since && (projectSlug === "" || task.projectSlug === projectSlug)).length;
}

export function repoOptions(projects: readonly OverviewProject[]) {
  return [...new Set(projects.flatMap((project) => project.repos))].sort();
}
