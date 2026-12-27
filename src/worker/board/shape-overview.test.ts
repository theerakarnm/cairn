import { describe, expect, it } from "vitest";
import type { OverviewRows } from "../db/overview";
import { bangkokDayBounds, bangkokLastDays } from "./bangkok-day";
import { shapeOverview } from "./shape-overview";

type ItemRow = OverviewRows["backlogItems"][number];
type LaneRow = OverviewRows["lanes"][number];
type TaskRow = OverviewRows["tasks"][number];

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
// 2027-01-15 00:00 in Bangkok.
const MIDNIGHT = Date.UTC(2027, 0, 14, 17);
const NOW = MIDNIGHT + 2 * HOUR;
const CHAT = "https://chat.example.com/room/1";

const PROJECT = { id: "p1", name: "Alpha", slug: "alpha", repo: null };

const item = (id: string, over: Partial<ItemRow> = {}): ItemRow => ({
  id,
  projectId: "p1",
  title: `Item ${id}`,
  column: "queue",
  chatUrl: CHAT,
  flagReason: null,
  flagChatUrl: null,
  flagRaisedAt: null,
  movedAt: 1000,
  ...over,
});

const lane = (id: string, over: Partial<LaneRow> = {}): LaneRow => ({
  id,
  projectId: "p1",
  backlogItemId: "f1",
  slug: `lane-${id}`,
  name: `Lane ${id}`,
  repo: "example",
  state: "idle",
  stateAt: 1000,
  lastRunStartedAt: 1000,
  lastWipAt: null,
  unpushedCommits: 0,
  ...over,
});

const task = (id: string, over: Partial<TaskRow> = {}): TaskRow => ({
  id,
  laneId: "a",
  projectId: "p1",
  title: `Task ${id}`,
  status: "in_progress",
  chatUrl: CHAT,
  flagReason: null,
  flagChatUrl: null,
  flagRaisedAt: null,
  movedAt: 1000,
  ...over,
});

const flag = (raisedAt: number, reason = "Needs a decision") => ({ flagReason: reason, flagChatUrl: `${CHAT}/flag`, flagRaisedAt: raisedAt });

const shape = (over: Partial<OverviewRows>, now = NOW) =>
  shapeOverview({ projects: [PROJECT], backlogItems: [], lanes: [], tasks: [], lastTaskMoves: [], done: [], runner: null, openRuns: [], ...over }, now);

const project = (page: ReturnType<typeof shape>, slug = "alpha") => {
  const found = page.projects.find((entry) => entry.slug === slug);
  if (!found) throw new Error(`no project ${slug}`);
  return found;
};

describe("bangkok day", () => {
  it("starts the day at Bangkok midnight", () => {
    expect(bangkokDayBounds(MIDNIGHT)).toEqual({ start: MIDNIGHT, end: MIDNIGHT + DAY });
    expect(bangkokDayBounds(MIDNIGHT - 1)).toEqual({ start: MIDNIGHT - DAY, end: MIDNIGHT });
    expect(bangkokLastDays(NOW, 30)).toEqual({ start: MIDNIGHT - 29 * DAY, end: MIDNIGHT + DAY });
  });
});

describe("project counts and items", () => {
  it("counts like the board: an item with lanes has left queue and spec", () => {
    const page = shape({
      backlogItems: [item("q1"), item("s1", { column: "spec" }), item("f1", { column: "spec" })],
      lanes: [lane("a")],
      tasks: [task("t1"), task("t2", { status: "pr_open" }), task("t3", { status: "pr_open" })],
    });

    expect(project(page).counts).toEqual({ queue: 1, spec: 1, doing: 1, pr: 2 });
    expect(project(page).hasOpenPr).toBe(true);
    expect(project(page).items.spec.map((entry) => entry.id)).toEqual(["s1"]);
  });

  it("lists every item newest move first, with no cap", () => {
    const tasks = Array.from({ length: 7 }, (_, index) => task(`t${index}`, { movedAt: index }));
    const page = shape({ lanes: [lane("a")], tasks });

    expect(project(page).items.doing.map((entry) => entry.id)).toEqual(["t6", "t5", "t4", "t3", "t2", "t1", "t0"]);
    expect(project(page).counts.doing).toBe(7);
  });

  it("links an item to its project page and a task to its task page, each segment encoded", () => {
    const page = shapeOverview(
      {
        projects: [{ id: "p1", name: "Alpha", slug: "al pha", repo: null }],
        backlogItems: [item("q1")],
        lanes: [lane("a", { slug: null, id: "a/b" })],
        tasks: [task("t 1", { laneId: "a/b" })],
        lastTaskMoves: [],
        done: [],
        runner: null,
        openRuns: [],
      },
      NOW,
    );
    const [entry] = page.projects;

    expect(entry?.path).toBe("/p/al%20pha");
    expect(entry?.items.queue[0]?.path).toBe("/p/al%20pha");
    expect(entry?.items.doing[0]?.path).toBe("/p/al%20pha/l/a%2Fb/t/t%201");
  });

  it("orders projects by name, and takes the last activity from items, lanes and the latest task move", () => {
    const page = shape({
      projects: [PROJECT, { id: "p0", name: "Zulu", slug: "zulu", repo: null }, { id: "p2", name: "Beta", slug: "beta", repo: null }],
      backlogItems: [item("q1", { movedAt: 10 })],
      lanes: [lane("a", { stateAt: 20, lastWipAt: 30 })],
      lastTaskMoves: [{ projectId: "p1", movedAt: 40 }],
    });

    expect(page.projects.map((entry) => entry.slug)).toEqual(["alpha", "beta", "zulu"]);
    expect(project(page).lastActivityAt).toBe(40);
    expect(project(page, "beta").lastActivityAt).toBeNull();
  });
});

describe("project flags", () => {
  it("counts every flag in the project and marks the flagged items", () => {
    const page = shape({
      backlogItems: [item("q1", flag(5)), item("f1", flag(6))],
      lanes: [lane("a")],
      tasks: [task("t1", flag(7)), task("t2", { status: "done", ...flag(8) }), task("t3")],
    });

    expect(project(page).flagCount).toBe(4);
    // Equal move times fall back to the id, newest id first.
    expect(project(page).items.doing.map((entry) => [entry.id, entry.isFlagged])).toEqual([
      ["t3", false],
      ["t1", true],
    ]);
  });

  it("marks paused, running and stale from the lanes, and a stale lane's tasks stale", () => {
    const quiet = shape({ lanes: [lane("a")], tasks: [task("t1")] });
    expect(project(quiet)).toMatchObject({ hasPaused: false, isRunning: false, hasStale: false, hasOpenPr: false });

    const paused = shape({ lanes: [lane("a", { state: "paused_usage_limit", stateAt: 5 })] });
    expect(project(paused)).toMatchObject({ hasPaused: true, isRunning: false, hasStale: false });

    const live = shape({ lanes: [lane("a", { state: "running" })], tasks: [task("t1")], runner: { laneId: "a", leaseExpiresAt: NOW + HOUR, blockedUntil: null } });
    expect(project(live)).toMatchObject({ isRunning: true, hasStale: false });
    expect(project(live).items.doing[0]?.isStale).toBe(false);

    const expired = shape({ lanes: [lane("a", { state: "running" })], tasks: [task("t1")], runner: { laneId: "a", leaseExpiresAt: NOW - HOUR, blockedUntil: null } });
    expect(project(expired)).toMatchObject({ isRunning: true, hasStale: true });
    expect(project(expired).items.doing[0]?.isStale).toBe(true);

    const unpushed = shape({ lanes: [lane("a", { unpushedCommits: 3, lastWipAt: NOW - DAY }), lane("b", { state: "merged", unpushedCommits: 3 })] });
    expect(project(unpushed).hasStale).toBe(true);
  });
});

describe("waiting", () => {
  it("lists every flag, newest first, with its project, lane and links", () => {
    const page = shape({
      backlogItems: [item("q1", flag(20, "Pick a name"))],
      lanes: [lane("a")],
      tasks: [task("t1", flag(30, "Set the secret")), task("t2", flag(10))],
    });

    expect(page.waiting.map((entry) => entry.id)).toEqual(["t1", "q1", "t2"]);
    expect(page.waiting[0]).toEqual({
      kind: "task",
      id: "t1",
      title: "Task t1",
      reason: "Set the secret",
      flaggedAt: 30,
      projectSlug: "alpha",
      projectName: "Alpha",
      laneName: "Lane a",
      chatUrl: CHAT,
      flagChatUrl: `${CHAT}/flag`,
      path: "/p/alpha/l/lane-a/t/t1",
    });
    expect(page.waiting[1]).toMatchObject({ kind: "backlog_item", laneName: null, path: "/p/alpha" });
  });
});

describe("repos", () => {
  const linked = { ...PROJECT, repo: "example-org/alpha" };

  it("shows the project's own repo in place of its lanes' repos", () => {
    const page = shape({ projects: [linked], lanes: [lane("a", { repo: "zeta" }), lane("b", { repo: "alpha" })] });

    expect(project(page).repos).toEqual(["example-org/alpha"]);
  });

  it("falls back to its lanes' repos, once each and sorted, when the project has none", () => {
    const page = shape({ lanes: [lane("a", { repo: "zeta" }), lane("b", { repo: null }), lane("c", { repo: "alpha" }), lane("d", { repo: "zeta" })] });

    expect(project(page).repos).toEqual(["alpha", "zeta"]);
    expect(project(shape({})).repos).toEqual([]);
  });

  it("names the project's repo for the running and paused lanes, else the lane's own", () => {
    const lanes = [lane("a", { state: "running" }), lane("b", { state: "paused_usage_limit", repo: null })];
    const live = { laneId: "a", leaseExpiresAt: NOW + HOUR, blockedUntil: null };

    const page = shape({ projects: [linked], lanes, runner: live });
    expect([page.running?.repo, page.paused[0]?.repo]).toEqual(["example-org/alpha", "example-org/alpha"]);

    const unlinked = shape({ lanes, runner: live });
    expect([unlinked.running?.repo, unlinked.paused[0]?.repo]).toEqual(["example", null]);
  });
});

describe("running and paused", () => {
  const runningLane = lane("a", { state: "running" });

  it("is the lane with a live lease, with the model, attempt and start of its open run", () => {
    const page = shape({
      lanes: [runningLane],
      runner: { laneId: "a", leaseExpiresAt: NOW + HOUR, blockedUntil: null },
      openRuns: [{ laneId: "a", startedAt: NOW - HOUR, model: "example-model", attempt: 3 }],
    });

    expect(page.running).toEqual({
      laneId: "a",
      laneName: "Lane a",
      projectSlug: "alpha",
      projectName: "Alpha",
      repo: "example",
      model: "example-model",
      attempt: 3,
      startedAt: NOW - HOUR,
      leaseExpiresAt: NOW + HOUR,
      path: "/p/alpha/l/lane-a",
    });
  });

  it("links a running lane without a slug by its id", () => {
    const page = shape({ lanes: [lane("a", { state: "running", slug: null })], runner: { laneId: "a", leaseExpiresAt: NOW + HOUR, blockedUntil: null } });
    expect(page.running?.path).toBe("/p/alpha/l/a");
  });

  it("has null run facts without an open run, and is null once the lease ran out", () => {
    const page = shape({ lanes: [runningLane], runner: { laneId: "a", leaseExpiresAt: NOW + HOUR, blockedUntil: null } });
    expect(page.running).toMatchObject({ model: null, attempt: null, startedAt: null });

    expect(shape({ lanes: [runningLane], runner: { laneId: "a", leaseExpiresAt: NOW, blockedUntil: null } }).running).toBeNull();
    expect(shape({ lanes: [runningLane] }).running).toBeNull();
  });

  it("lists paused lanes newest first, with the resume time only while it is ahead", () => {
    const lanes = [lane("a", { state: "paused_usage_limit", stateAt: 5, lastWipAt: 4 }), lane("b", { state: "paused_usage_limit", stateAt: 9 }), lane("c")];

    const page = shape({ lanes, runner: { laneId: null, leaseExpiresAt: null, blockedUntil: NOW + HOUR } });
    expect(page.paused.map((entry) => [entry.laneId, entry.resumeAfter])).toEqual([
      ["b", NOW + HOUR],
      ["a", NOW + HOUR],
    ]);
    expect(page.paused[1]).toEqual({
      laneId: "a",
      laneName: "Lane a",
      projectSlug: "alpha",
      projectName: "Alpha",
      repo: "example",
      lastCheckpointAt: 4,
      resumeAfter: NOW + HOUR,
      path: "/p/alpha/l/lane-a",
    });
    expect(shape({ lanes, runner: { laneId: null, leaseExpiresAt: null, blockedUntil: NOW - 1 } }).paused.map((entry) => entry.resumeAfter)).toEqual([null, null]);
  });
});

describe("done", () => {
  const windowStart = MIDNIGHT - 29 * DAY;

  it("keeps only the last 30 Bangkok days, newest first", () => {
    const page = shape({
      done: [
        { projectId: "p1", finishedAt: windowStart - 1 },
        { projectId: "p1", finishedAt: windowStart },
        { projectId: "p1", finishedAt: NOW - HOUR },
      ],
    });

    expect(page.doneRecent).toEqual([
      { projectSlug: "alpha", finishedAt: NOW - HOUR },
      { projectSlug: "alpha", finishedAt: windowStart },
    ]);
  });

  it("counts done today from Bangkok midnight", () => {
    const done = [
      { projectId: "p1", finishedAt: MIDNIGHT - 1 },
      { projectId: "p1", finishedAt: MIDNIGHT },
      { projectId: "p1", finishedAt: NOW },
    ];

    expect(shape({ done }).doneToday).toBe(2);
    expect(shape({ done }, MIDNIGHT - 1).doneToday).toBe(1);
  });
});
