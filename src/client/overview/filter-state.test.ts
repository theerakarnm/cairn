import { describe, expect, it } from "vitest";
import { emptyOverview, NOW, overviewItem, overviewProject, projectWithItems } from "../test/overview";
import { doneCount, filterProjects, hasActiveFilters, needsAttention, type OverviewFilters, parseFilters, serializeFilters, tileCounts } from "./filter-state";

const none: OverviewFilters = { status: null, focus: false, q: "", project: "", repo: "", done: 7 };
const parse = (query: string) => parseFilters(new URLSearchParams(query));

describe("parseFilters and serializeFilters", () => {
  it("reads every filter from the address", () => {
    expect(parse("s=flag&focus=1&q=abc&project=x&repo=y&done=30")).toEqual({ status: "flag", focus: true, q: "abc", project: "x", repo: "y", done: 30 });
  });

  it("falls back to the defaults for an empty or unknown address, and never throws", () => {
    expect(parse("")).toEqual(none);
    expect(parse("s=bogus&focus=yes&done=99")).toEqual(none);
    expect(parse("done=abc&s=")).toEqual(none);
  });

  it("writes only what differs from the defaults", () => {
    expect(serializeFilters(none).toString()).toBe("");
    expect(serializeFilters({ ...none, status: "run", done: 1 }).toString()).toBe("s=run&done=1");
  });

  it("round-trips", () => {
    const filters: OverviewFilters = { status: "pr", focus: true, q: "สวัสดี & more", project: "p", repo: "a/b", done: 30 };

    expect(parseFilters(serializeFilters(filters))).toEqual(filters);
  });
});

describe("needsAttention", () => {
  it("is a flag, a paused lane or a stale lane, and not an open PR or a run alone", () => {
    expect(needsAttention(overviewProject("a", { flagCount: 1 }))).toBe(true);
    expect(needsAttention(overviewProject("a", { hasPaused: true }))).toBe(true);
    expect(needsAttention(overviewProject("a", { hasStale: true }))).toBe(true);
    expect(needsAttention(overviewProject("a", { hasOpenPr: true }))).toBe(false);
    expect(needsAttention(overviewProject("a", { isRunning: true }))).toBe(false);
  });
});

describe("hasActiveFilters", () => {
  it("is true for any narrowing filter and false for the done window alone", () => {
    expect(hasActiveFilters(none)).toBe(false);
    expect(hasActiveFilters({ ...none, done: 30 })).toBe(false);
    for (const patch of [{ status: "flag" }, { focus: true }, { q: "a" }, { project: "x" }, { repo: "y" }] as const) {
      expect(hasActiveFilters({ ...none, ...patch })).toBe(true);
    }
  });
});

describe("filterProjects", () => {
  const projects = [
    overviewProject("flagged", { flagCount: 2 }),
    overviewProject("running", { isRunning: true }),
    overviewProject("pr", { hasOpenPr: true }),
    overviewProject("plain", { repos: ["acme/other"] }),
  ];
  const slugs = (filters: Partial<OverviewFilters>) => filterProjects(projects, { ...none, ...filters }).map((project) => project.slug);

  it("counts projects per tile", () => {
    expect(tileCounts(projects)).toEqual({ flag: 1, run: 1, limit: 0, stale: 0, pr: 1 });
  });

  it("keeps the projects of the chosen status", () => {
    expect(slugs({ status: "run" })).toEqual(["running"]);
    expect(slugs({ status: "pr" })).toEqual(["pr"]);
  });

  it("combines the status, the attention toggle, the project and the repo", () => {
    expect(slugs({ focus: true })).toEqual(["flagged"]);
    expect(slugs({ focus: true, status: "run" })).toEqual([]);
    expect(slugs({ project: "plain" })).toEqual(["plain"]);
    expect(slugs({ repo: "acme/other" })).toEqual(["plain"]);
    expect(slugs({ repo: "acme/other", project: "pr" })).toEqual([]);
  });

  it("matches the search on the name, the repo and any item title, without case", () => {
    const withItems = projectWithItems("many", { spec: Array.from({ length: 9 }, (_, index) => overviewItem(`s${index}`, { title: index === 8 ? "The Needle task" : `Other ${index}` })) });

    expect(filterProjects([...projects, withItems], { ...none, q: "needle" }).map((project) => project.slug)).toEqual(["many"]);
    expect(slugs({ q: "FLAGGED" })).toEqual(["flagged"]);
    expect(slugs({ q: "acme/other" })).toEqual(["plain"]);
    expect(slugs({ q: "  " })).toHaveLength(4);
  });
});

describe("doneCount", () => {
  const DAY = 24 * 60 * 60 * 1000;
  // NOW is 05:13 in Bangkok, so Bangkok midnight was 5 h 13 min earlier.
  const overview = emptyOverview({
    doneRecent: [
      { projectSlug: "a", finishedAt: NOW - 60_000 },
      { projectSlug: "b", finishedAt: NOW - 6 * 60 * 60 * 1000 },
      { projectSlug: "a", finishedAt: NOW - 3 * DAY },
      { projectSlug: "a", finishedAt: NOW - 10 * DAY },
    ],
  });

  it("counts the Bangkok days back from today, today included", () => {
    expect(doneCount(overview, 1, "")).toBe(1);
    expect(doneCount(overview, 7, "")).toBe(3);
    expect(doneCount(overview, 30, "")).toBe(4);
  });

  it("counts one project when one is chosen", () => {
    expect(doneCount(overview, 30, "a")).toBe(3);
  });
});
