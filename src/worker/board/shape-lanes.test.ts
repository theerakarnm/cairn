import { describe, expect, it } from "vitest";
import type { LaneRows } from "../db/board";
import { isStale, shapeLanes, STALE_AFTER_MS } from "./shape-lanes";

type LaneRow = LaneRows["lanes"][number];
type RunnerRow = NonNullable<LaneRows["runner"]>;
type RunRow = LaneRows["runLog"][number];

const NOW = 1_800_000_000_000;
const HOUR = 60 * 60 * 1000;
const FUTURE = NOW + HOUR;
const PAST = NOW - HOUR;

const lane = (id: string, over: Partial<LaneRow> = {}): LaneRow => ({
  id,
  name: `lane-${id}`,
  projectName: "Example project",
  projectRepo: null,
  repo: "example",
  worktreePath: `~/wt/example/${id}`,
  state: "idle",
  stateAt: NOW - 5 * HOUR,
  // A claim opens its run at the instant it sets the state.
  lastRunStartedAt: NOW - 5 * HOUR,
  lastWipAt: NOW - HOUR,
  dirtyFiles: 0,
  unpushedCommits: 0,
  notes: null,
  ...over,
});

const runner = (over: Partial<RunnerRow> = {}): RunnerRow => ({ laneId: null, leaseExpiresAt: null, blockedUntil: null, ...over });

const shape = (lanes: LaneRow[], theRunner: RunnerRow | null = null) => shapeLanes({ lanes, runner: theRunner, runLog: [] }, NOW);

describe("banner", () => {
  it.each([
    ["no runner row", [], null, { kind: "free" }],
    ["a lane id with no lease", [lane("a")], runner({ laneId: "a" }), { kind: "free" }],
    ["an expired lease", [lane("a")], runner({ laneId: "a", leaseExpiresAt: PAST }), { kind: "free" }],
    ["a past block", [], runner({ blockedUntil: PAST }), { kind: "free" }],
    ["a future block", [], runner({ blockedUntil: FUTURE }), { kind: "blocked", resumeAfter: FUTURE }],
    [
      "a live lease",
      [lane("a", { state: "running" })],
      runner({ laneId: "a", leaseExpiresAt: FUTURE }),
      {
        kind: "running",
        laneName: "lane-a",
        projectName: "Example project",
        repo: "example",
        worktreePath: "~/wt/example/a",
        leaseExpiresAt: FUTURE,
        model: null,
        startedAt: null,
      },
    ],
    ["a block and a live lease", [lane("a", { state: "running" })], runner({ laneId: "a", leaseExpiresAt: FUTURE, blockedUntil: FUTURE }), { kind: "blocked", resumeAfter: FUTURE }],
  ])("shows %s", (_name, lanes, theRunner, expected) => {
    expect(shape(lanes, theRunner).banner).toEqual(expected);
  });

  it("names the project's repo for the lane holding the lock, else the lane's own", () => {
    const holder = (over: Partial<LaneRow>) => shape([lane("a", { state: "running", ...over })], runner({ laneId: "a", leaseExpiresAt: FUTURE })).banner;

    expect(holder({ projectRepo: "example-org/example" })).toMatchObject({ kind: "running", repo: "example-org/example" });
    expect(holder({ projectRepo: "example-org/example", repo: null })).toMatchObject({ kind: "running", repo: "example-org/example" });
    expect(holder({ repo: null })).toMatchObject({ kind: "running", repo: null });
  });

  it("fails loudly when the lane holding the lock is not in the rows", () => {
    expect(() => shape([], runner({ laneId: "gone", leaseExpiresAt: FUTURE }))).toThrow("inconsistent");
  });
});

describe("paused", () => {
  it("lists paused lanes newest first, ties by id, with the resume time only while it is ahead", () => {
    const lanes = [
      lane("a", { state: "paused_usage_limit", stateAt: 10 }),
      lane("c", { state: "paused_usage_limit", stateAt: 20 }),
      lane("b", { state: "paused_usage_limit", stateAt: 20 }),
      lane("d", { state: "idle" }),
    ];

    expect(shape(lanes, runner({ blockedUntil: FUTURE })).paused.map((entry) => [entry.laneId, entry.resumeAfter])).toEqual([
      ["b", FUTURE],
      ["c", FUTURE],
      ["a", FUTURE],
    ]);
    expect(shape(lanes, runner({ blockedUntil: PAST })).paused.map((entry) => entry.resumeAfter)).toEqual([null, null, null]);
  });

  it("carries the checkpoint time and only the first non-empty line of the notes", () => {
    const [entry] = shape([lane("a", { state: "paused_usage_limit", lastWipAt: 42, notes: "\n  \n  Step two next  \nsecret second line" })]).paused;

    expect(entry).toEqual({
      laneId: "a",
      laneName: "lane-a",
      projectName: "Example project",
      repo: "example",
      lastCheckpointAt: 42,
      firstNoteLine: "Step two next",
      resumeAfter: null,
    });
  });

  it("cuts a long first line to 200 characters", () => {
    const [entry] = shape([lane("a", { state: "paused_usage_limit", notes: "x".repeat(300) })]).paused;

    expect(entry?.firstNoteLine).toBe("x".repeat(200));
  });
});

describe("deletable", () => {
  const closed = (id: string, over: Partial<LaneRow> = {}) => lane(id, { state: "merged", stateAt: 100, ...over });

  it.each([
    ["dirty count unknown", { dirtyFiles: null }],
    ["unpushed count unknown", { unpushedCommits: null }],
    ["dirty files", { dirtyFiles: 2 }],
    ["unpushed commits", { unpushedCommits: 1 }],
    ["no worktree path", { worktreePath: null }],
    ["an idle state", { state: "idle" as const }],
  ])("leaves out a lane with %s", (_name, over) => {
    expect(shape([closed("a", over)]).deletable).toEqual([]);
  });

  it("leaves out the lane the runner holds with a live lease, but not one with an expired lease", () => {
    const lanes = [closed("a")];

    expect(shape(lanes, runner({ laneId: "a", leaseExpiresAt: FUTURE })).deletable).toEqual([]);
    expect(shape(lanes, runner({ laneId: "a", leaseExpiresAt: PAST })).deletable).toHaveLength(1);
  });

  it("lists clean closed lanes newest first, ties by id", () => {
    const lanes = [closed("a", { stateAt: 5 }), closed("c", { state: "dropped", stateAt: 9 }), closed("b", { stateAt: 9 })];

    expect(shape(lanes).deletable.map((entry) => [entry.laneId, entry.outcome, entry.closedAt])).toEqual([
      ["b", "merged", 9],
      ["c", "dropped", 9],
      ["a", "merged", 5],
    ]);
    expect(shape([closed("a")]).deletable[0]).toEqual({
      laneId: "a",
      laneName: "lane-a",
      projectName: "Example project",
      repo: "example",
      worktreePath: "~/wt/example/a",
      outcome: "merged",
      closedAt: 100,
    });
  });
});

describe("stale", () => {
  const unpushed = (id: string, over: Partial<LaneRow> = {}) => lane(id, { unpushedCommits: 3, ...over });

  it.each([
    ["a checkpoint 23h59m old", unpushed("a", { lastWipAt: NOW - STALE_AFTER_MS + 60_000 }), []],
    ["a checkpoint exactly 24h old", unpushed("a", { lastWipAt: NOW - STALE_AFTER_MS }), ["unpushed_old"]],
    ["no checkpoint ever", unpushed("a", { lastWipAt: null }), ["unpushed_old"]],
    ["an unknown unpushed count", unpushed("a", { lastWipAt: null, unpushedCommits: null }), []],
    ["no unpushed commits", unpushed("a", { lastWipAt: null, unpushedCommits: 0 }), []],
    ["a merged lane with old unpushed commits", unpushed("a", { state: "merged", lastWipAt: null }), []],
    ["a running lane with no lease", lane("a", { state: "running" }), ["run_expired"]],
  ])("for %s lists %j", (_name, row, reasons) => {
    expect(shape([row]).stale.map((entry) => entry.reason)).toEqual(reasons);
  });

  it("leaves out a running lane that holds a live lease, and lists one whose lease ran out", () => {
    const lanes = [lane("a", { state: "running" })];

    expect(shape(lanes, runner({ laneId: "a", leaseExpiresAt: FUTURE })).stale).toEqual([]);
    expect(shape(lanes, runner({ laneId: "a", leaseExpiresAt: PAST })).stale).toHaveLength(1);
  });

  it("lists a lane someone else holds the lock for as expired", () => {
    const lanes = [lane("a", { state: "running" }), lane("b", { state: "running" })];

    expect(shape(lanes, runner({ laneId: "b", leaseExpiresAt: FUTURE })).stale.map((entry) => entry.laneId)).toEqual(["a"]);
  });

  it("leaves out a lane GitHub set running, which no claim has run since its state changed", () => {
    const lanes = [
      lane("a", { state: "running", stateAt: PAST, lastRunStartedAt: null }),
      lane("b", { state: "running", stateAt: PAST, lastRunStartedAt: PAST - HOUR }),
    ];

    expect(shape(lanes).stale).toEqual([]);
    expect(lanes.map((row) => isStale(row, null, NOW))).toEqual([false, false]);
  });

  it("lists a claimed run with no lease, also once a later claim on another lane ended it", () => {
    const lanes = [lane("a", { state: "running", stateAt: PAST, lastRunStartedAt: PAST }), lane("b", { state: "running", stateAt: NOW, lastRunStartedAt: NOW })];

    expect(shape(lanes, runner({ laneId: "b", leaseExpiresAt: FUTURE })).stale.map((entry) => [entry.laneId, entry.reason])).toEqual([["a", "run_expired"]]);
  });

  it("lists the oldest checkpoint first, ties by id, falling back to the state time", () => {
    const lanes = [
      unpushed("c", { lastWipAt: 30 }),
      unpushed("b", { lastWipAt: 30 }),
      unpushed("a", { lastWipAt: 50 }),
      unpushed("d", { lastWipAt: null, stateAt: 10 }),
    ];

    expect(shape(lanes).stale.map((entry) => entry.laneId)).toEqual(["d", "b", "c", "a"]);
  });

  it("shows a paused lane on both lists, with notes only on the paused one", () => {
    const page = shape([unpushed("a", { state: "paused_usage_limit", lastWipAt: 5, notes: "Resume at step two" })]);

    expect(page.paused.map((entry) => entry.laneId)).toEqual(["a"]);
    expect(page.stale[0]).toEqual({
      laneId: "a",
      laneName: "lane-a",
      projectName: "Example project",
      repo: "example",
      worktreePath: "~/wt/example/a",
      state: "paused_usage_limit",
      reason: "unpushed_old",
      lastCheckpointAt: 5,
      unpushedCommits: 3,
    });
  });
});

describe("isStale", () => {
  it("agrees with the stale list for every lane", () => {
    const lanes = [
      lane("a", { state: "running" }),
      lane("b", { state: "running" }),
      lane("c", { unpushedCommits: 2, lastWipAt: NOW - STALE_AFTER_MS }),
      lane("d", { unpushedCommits: 2 }),
      lane("e", { state: "merged", unpushedCommits: 2, lastWipAt: null }),
    ];
    const theRunner = runner({ laneId: "b", leaseExpiresAt: FUTURE });

    // The list is ordered by checkpoint age, so compare membership, not order.
    const flagged = lanes.filter((row) => isStale(row, theRunner, NOW)).map((row) => row.id);
    expect(flagged.sort()).toEqual(shape(lanes, theRunner).stale.map((entry) => entry.laneId).sort());
    expect(isStale(lane("a", { state: "running" }), null, NOW)).toBe(true);
  });
});

describe("run log", () => {
  const run = (id: string, over: Partial<RunRow> = {}): RunRow => ({
    id,
    laneId: "a",
    laneName: "lane-a",
    projectName: "Example project",
    startedAt: NOW - HOUR,
    endedAt: null,
    endReason: null,
    model: "example-model",
    attempt: 1,
    ...over,
  });
  const shapeRuns = (runLog: RunRow[], theRunner: RunnerRow | null = null, lanes: LaneRow[] = []) => shapeLanes({ lanes, runner: theRunner, runLog }, NOW);

  it("marks an open run of the lease holder running, any other open run stale, and an ended run ended", () => {
    const runs = [run("r1", { startedAt: 3 }), run("r2", { laneId: "b", startedAt: 2 }), run("r3", { startedAt: 1, endedAt: 2, endReason: "superseded" })];

    expect(shapeRuns(runs, runner({ laneId: "a", leaseExpiresAt: FUTURE }), [lane("a", { state: "running" })]).runLog.map((entry) => [entry.id, entry.status, entry.reason])).toEqual([
      ["r1", "running", null],
      ["r2", "stale", null],
      ["r3", "ended", "superseded"],
    ]);
    expect(shapeRuns(runs, runner({ laneId: "a", leaseExpiresAt: PAST })).runLog.map((entry) => entry.status)).toEqual(["stale", "stale", "ended"]);
    expect(shapeRuns(runs).runLog.map((entry) => entry.status)).toEqual(["stale", "stale", "ended"]);
  });

  it("lists the newest start first, ties by id, with the fields of the row", () => {
    const page = shapeRuns([run("r1", { startedAt: 5 }), run("r3", { startedAt: 9 }), run("r2", { startedAt: 9, endedAt: 12, endReason: "ended", attempt: 2 })]);

    expect(page.runLog.map((entry) => entry.id)).toEqual(["r3", "r2", "r1"]);
    expect(page.runLog[1]).toEqual({
      id: "r2",
      laneId: "a",
      laneName: "lane-a",
      projectName: "Example project",
      startedAt: 9,
      endedAt: 12,
      reason: "ended",
      status: "ended",
      model: "example-model",
      attempt: 2,
    });
  });

  it("puts the model and start of the holder's open run on the running banner", () => {
    const page = shapeRuns([run("old", { startedAt: 1, endedAt: 2, endReason: "ended", model: "old-model" }), run("r1", { startedAt: 7 })], runner({ laneId: "a", leaseExpiresAt: FUTURE }), [
      lane("a", { state: "running" }),
    ]);

    expect(page.banner).toMatchObject({ kind: "running", model: "example-model", startedAt: 7 });
  });
});
