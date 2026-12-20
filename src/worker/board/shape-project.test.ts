import { describe, expect, it } from "vitest";
import type { LaneState } from "../db/lane-states";
import type { LanePageRows, ProjectPageRows, TaskPageRows } from "../db/project-page";
import { shapeLanePage, shapeProjectPage, shapeTaskPage } from "./shape-project";

type ItemRow = ProjectPageRows["backlogItems"][number];
type LaneRow = ProjectPageRows["lanes"][number];
type TaskRow = ProjectPageRows["tasks"][number];

const PROJECT = { id: "p1", name: "Alpha", slug: "alpha", repo: null };

const item = (id: string, over: Partial<ItemRow> = {}): ItemRow => ({
  id,
  title: `Item ${id}`,
  column: "spec",
  flagReason: null,
  flagRaisedAt: null,
  movedAt: 1000,
  createdAt: 1000,
  ...over,
});

const lane = (id: string, backlogItemId: string, over: Partial<LaneRow> = {}): LaneRow => ({
  id,
  backlogItemId,
  slug: `lane-${id}`,
  name: `Lane ${id}`,
  repo: "example",
  state: "new",
  stateAt: 1000,
  lastRunStartedAt: 1000,
  lastWipAt: null,
  unpushedCommits: null,
  createdAt: 1000,
  ...over,
});

const task = (id: string, laneId: string, over: Partial<TaskRow> = {}): TaskRow => ({
  id,
  laneId,
  title: `Task ${id}`,
  status: "in_progress",
  flagReason: null,
  flagRaisedAt: null,
  movedAt: 1000,
  ...over,
});

const flag = (raisedAt: number, reason = "Needs a decision") => ({ flagReason: reason, flagRaisedAt: raisedAt });

const NOW = 1_800_000_000_000;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const shape = (over: Partial<ProjectPageRows>) => shapeProjectPage({ project: PROJECT, backlogItems: [], lanes: [], tasks: [], runner: null, ...over }, NOW);

describe("waiting", () => {
  it("marks a lane waiting when one of its tasks is flagged, finished tasks included, and its feature with it", () => {
    const page = shape({
      backlogItems: [item("f1"), item("f2")],
      lanes: [lane("a", "f1"), lane("b", "f1"), lane("c", "f2")],
      tasks: [task("t1", "a", { status: "done", ...flag(10) }), task("t2", "b"), task("t3", "c")],
    });

    expect(page.features.map((feature) => [feature.id, feature.isWaiting, feature.lanes.map((entry) => entry.isWaiting)])).toEqual([
      ["f1", true, [true, false]],
      ["f2", false, [false]],
    ]);
  });

  it("marks a feature waiting when the backlog item itself is flagged, without marking its lanes", () => {
    const page = shape({ backlogItems: [item("f1", flag(10))], lanes: [lane("a", "f1")] });

    expect(page.features[0]).toMatchObject({ isWaiting: true, lanes: [{ id: "a", isWaiting: false }] });
  });

  it("lists every flag in the project newest first, with the lane of a flagged task", () => {
    const page = shape({
      backlogItems: [item("f1", flag(20, "Pick a name"))],
      lanes: [lane("a", "f1", { slug: null })],
      tasks: [task("t1", "a", flag(30, "Set the secret")), task("t2", "a", flag(10, "Old question")), task("t3", "a")],
    });

    expect(page.waiting).toEqual([
      { kind: "task", id: "t1", title: "Task t1", reason: "Set the secret", lane: { id: "a", slug: null } },
      { kind: "backlog_item", id: "f1", title: "Item f1", reason: "Pick a name" },
      { kind: "task", id: "t2", title: "Task t2", reason: "Old question", lane: { id: "a", slug: null } },
    ]);
  });
});

describe("feature done", () => {
  const cases: [string, (LaneState | null)[], boolean][] = [
    ["no lanes", [], false],
    ["every lane merged", ["merged", "merged"], true],
    ["merged and dropped lanes", ["merged", "dropped"], true],
    ["one lane still idle", ["merged", "idle"], false],
    ["a lane with no state", ["merged", null], false],
  ];

  it.each(cases)("is right for %s", (_name, states, done) => {
    const page = shape({ backlogItems: [item("f1")], lanes: states.map((state, index) => lane(`l${index}`, "f1", { state })) });

    expect(page.features[0]?.isDone).toBe(done);
  });

  it("counts closed lanes and the done tasks out of the ones not cancelled", () => {
    const page = shape({
      backlogItems: [item("f1")],
      lanes: [lane("a", "f1", { state: "merged" }), lane("b", "f1", { state: "running" })],
      tasks: [task("t1", "b", { status: "done" }), task("t2", "b", { status: "cancelled" }), task("t3", "b", { status: "pr_open" })],
    });

    expect(page.features[0]).toMatchObject({ closedLanes: 1, lanes: [{ id: "a", tasksDone: 0, tasksTotal: 0 }, { id: "b", tasksDone: 1, tasksTotal: 2 }] });
  });
});

describe("repos", () => {
  it("lists each lane repo once, sorted, skipping lanes with no repo", () => {
    const page = shape({
      backlogItems: [item("f1")],
      lanes: [lane("a", "f1", { repo: "zeta" }), lane("b", "f1", { repo: null }), lane("c", "f1", { repo: "alpha" }), lane("d", "f1", { repo: "zeta" })],
    });

    expect(page.repos).toEqual(["alpha", "zeta"]);
  });

  it("is an empty list for a project with no lanes", () => {
    expect(shape({}).repos).toEqual([]);
  });

  it("is only the project's own repo once the project has one", () => {
    const page = shape({ project: { ...PROJECT, repo: "example-org/alpha" }, backlogItems: [item("f1")], lanes: [lane("a", "f1", { repo: "zeta" })] });

    expect(page.repos).toEqual(["example-org/alpha"]);
    expect(page.project).toEqual({ id: "p1", name: "Alpha", slug: "alpha" });
  });
});

describe("features and lanes", () => {
  it("lists features and their lanes oldest first, ties by id, whatever the row order", () => {
    const page = shape({
      backlogItems: [item("f2", { createdAt: 5 }), item("f3", { createdAt: 1 }), item("f1", { createdAt: 5 })],
      lanes: [lane("b", "f1", { createdAt: 9 }), lane("c", "f1", { createdAt: 2 }), lane("a", "f1", { createdAt: 9 })],
    });

    expect(page.features.map((feature) => feature.id)).toEqual(["f3", "f1", "f2"]);
    expect(page.features[1]?.lanes.map((entry) => entry.id)).toEqual(["c", "a", "b"]);
  });

  it("keeps a lane whose backlog item is missing in its own bucket instead of dropping it", () => {
    const page = shape({ backlogItems: [item("f1")], lanes: [lane("a", "f1"), lane("lost", "gone", { createdAt: 3 })], tasks: [task("t1", "lost")] });

    expect(page.features.flatMap((feature) => feature.lanes.map((entry) => entry.id))).toEqual(["a"]);
    expect(page.unfiledLanes).toEqual([{ id: "lost", slug: "lane-lost", name: "Lane lost", state: "new", isWaiting: false, isStale: false, tasksDone: 0, tasksTotal: 1 }]);
  });

  it("has an empty bucket when every lane has its backlog item", () => {
    expect(shape({ backlogItems: [item("f1")], lanes: [lane("a", "f1")] }).unfiledLanes).toEqual([]);
  });
});

describe("counts and activity", () => {
  it("counts like the board: an item with lanes has left queue and spec", () => {
    const page = shape({
      backlogItems: [item("q1", { column: "queue" }), item("s1"), item("s2"), item("s3")],
      lanes: [lane("a", "s3")],
      tasks: [task("t1", "a"), task("t2", "a", { status: "pr_open" }), task("t3", "a", { status: "done" })],
    });

    expect(page.counts).toEqual({ queue: 1, spec: 2, inProgress: 1, prOpen: 1 });
  });

  it("takes the latest move, lane state or checkpoint as the last activity, and none for an empty project", () => {
    const page = shape({
      backlogItems: [item("f1", { movedAt: 10 })],
      lanes: [lane("a", "f1", { stateAt: 20, lastWipAt: 40 })],
      tasks: [task("t1", "a", { movedAt: 30 })],
    });

    expect(page.lastActivityAt).toBe(40);
    expect(shape({}).lastActivityAt).toBeNull();
  });
});

describe("stale", () => {
  const live = { laneId: "a", leaseExpiresAt: NOW + HOUR };
  const expired = { laneId: "a", leaseExpiresAt: NOW - HOUR };
  const staleOf = (page: ReturnType<typeof shape>) => page.features.flatMap((feature) => feature.lanes.map((entry) => [entry.id, entry.isStale]));

  it("marks a running lane stale once its lease has run out, and not while it holds a live lease", () => {
    const rows = { backlogItems: [item("f1")], lanes: [lane("a", "f1", { state: "running" })] };

    expect(staleOf(shape({ ...rows, runner: expired }))).toEqual([["a", true]]);
    expect(staleOf(shape({ ...rows, runner: live }))).toEqual([["a", false]]);
    expect(staleOf(shape(rows))).toEqual([["a", true]]);
  });

  it("marks an idle lane with day-old unpushed commits stale, but never a closed lane", () => {
    const page = shape({
      backlogItems: [item("f1")],
      lanes: [
        lane("a", "f1", { state: "idle", unpushedCommits: 2, lastWipAt: NOW - DAY }),
        lane("b", "f1", { state: "idle", unpushedCommits: 2, lastWipAt: NOW - HOUR }),
        lane("c", "f1", { state: "merged", unpushedCommits: 2, lastWipAt: NOW - 2 * DAY }),
        lane("d", "f1", { state: "dropped", unpushedCommits: 2, lastWipAt: null }),
      ],
    });

    expect(staleOf(page)).toEqual([
      ["a", true],
      ["b", false],
      ["c", false],
      ["d", false],
    ]);
  });

  it("marks a feature hasStale exactly when one of its lanes is stale", () => {
    const page = shape({
      backlogItems: [item("f1"), item("f2"), item("f3")],
      lanes: [lane("a", "f1", { state: "running" }), lane("b", "f1"), lane("c", "f2")],
      runner: expired,
    });

    expect(page.features.map((feature) => [feature.id, feature.hasStale])).toEqual([
      ["f1", true],
      ["f2", false],
      ["f3", false],
    ]);
  });
});

describe("lane page", () => {
  type LaneFields = LanePageRows["lane"];
  type LaneTask = LanePageRows["tasks"][number];

  const laneFields = (over: Partial<LaneFields> = {}): LaneFields => ({
    id: "l1",
    backlogItemId: "f1",
    slug: "lane-a",
    name: "Lane A",
    state: "running",
    repo: "example",
    branch: "lane-a",
    worktreePath: "~/wt/example/lane-a",
    prUrl: null,
    model: "example-model",
    effort: "high",
    attempts: 2,
    lastWipAt: 50,
    dirtyFiles: 1,
    unpushedCommits: 0,
    notes: "Next: wire the form",
    stateAt: 40,
    lastRunStartedAt: 40,
    ...over,
  });

  const laneTask = (id: string, over: Partial<LaneTask> = {}): LaneTask => ({ id, title: `Task ${id}`, status: "in_progress", prUrl: null, flagRaisedAt: null, createdAt: 1000, ...over });

  const shapeLane = (over: Partial<LanePageRows>) =>
    shapeLanePage({ project: PROJECT, feature: { id: "f1", title: "Item f1" }, lane: laneFields(), tasks: [], checklists: [], runner: null, ...over }, NOW);

  it("is waiting when a task of the lane is flagged, and lists the tasks oldest first, ties by id", () => {
    const page = shapeLane({ tasks: [laneTask("t3", { createdAt: 5 }), laneTask("t2", { createdAt: 9, flagRaisedAt: 70 }), laneTask("t1", { createdAt: 5 })] });

    expect(page.lane.isWaiting).toBe(true);
    expect(page.tasks.map((entry) => [entry.id, entry.isFlagged])).toEqual([
      ["t1", false],
      ["t3", false],
      ["t2", true],
    ]);
  });

  it("is not waiting when no task is flagged", () => {
    expect(shapeLane({ tasks: [laneTask("t1")] }).lane.isWaiting).toBe(false);
  });

  it("is stale when its run lease has run out or its old commits are unpushed, never once closed", () => {
    expect(shapeLane({ runner: { laneId: "l1", leaseExpiresAt: NOW - HOUR } }).lane.isStale).toBe(true);
    expect(shapeLane({ runner: { laneId: "l1", leaseExpiresAt: NOW + HOUR } }).lane.isStale).toBe(false);
    expect(shapeLane({ lane: laneFields({ state: "idle", unpushedCommits: 1, lastWipAt: NOW - DAY }) }).lane.isStale).toBe(true);
    expect(shapeLane({ lane: laneFields({ state: "merged", unpushedCommits: 1, lastWipAt: NOW - DAY }) }).lane.isStale).toBe(false);
  });

  it("sends exactly the fields the page shows", () => {
    const page = shapeLane({ tasks: [laneTask("t1")] });

    expect(Object.keys(page).sort()).toEqual(["feature", "lane", "project", "tasks"]);
    expect(page.project).toEqual({ name: "Alpha", slug: "alpha" });
    expect(Object.keys(page.lane).sort()).toEqual([
      "attempts",
      "branch",
      "dirtyFiles",
      "effort",
      "id",
      "isStale",
      "isWaiting",
      "lastWipAt",
      "model",
      "name",
      "notes",
      "prUrl",
      "repo",
      "slug",
      "state",
      "unpushedCommits",
      "worktreePath",
    ]);
    expect(page.tasks).toEqual([{ id: "t1", title: "Task t1", status: "in_progress", prUrl: null, isFlagged: false, checklist: { done: 0, total: 0 } }]);
  });

  it("gives each task its own checklist count, and 0 of 0 to a task with no items", () => {
    const page = shapeLane({
      tasks: [laneTask("t1", { createdAt: 1 }), laneTask("t2", { createdAt: 2 }), laneTask("t3", { createdAt: 3 })],
      checklists: [
        { taskId: "t3", done: 0, total: 4 },
        { taskId: "t1", done: 2, total: 3 },
      ],
    });

    expect(page.tasks.map((entry) => [entry.id, entry.checklist])).toEqual([
      ["t1", { done: 2, total: 3 }],
      ["t2", { done: 0, total: 0 }],
      ["t3", { done: 0, total: 4 }],
    ]);
  });
});

describe("task page", () => {
  type TaskFields = TaskPageRows["task"];

  const taskFields = (over: Partial<TaskFields> = {}): TaskFields => ({
    id: "t1",
    title: "Task t1",
    status: "in_progress",
    description: "Use the staging key",
    prUrl: null,
    chatUrl: "https://chat.example.com/1",
    flagReason: null,
    flagRaisedAt: null,
    movedAt: 10,
    createdAt: 10,
    finishedAt: null,
    ...over,
  });

  const shapeTask = (over: Partial<TaskPageRows>) =>
    shapeTaskPage({
      project: PROJECT,
      feature: { id: "f1", title: "Item f1" },
      lane: { id: "l1", slug: "lane-a", name: "Lane A", repo: "example" },
      task: taskFields(),
      events: [],
      checklist: [],
      ...over,
    });

  const kindsAndTimes = (page: ReturnType<typeof shapeTask>) => page.timeline.map((entry) => [entry.kind, entry.at]);

  it("sends exactly the fields the page shows", () => {
    const page = shapeTask({
      task: taskFields({ ...flag(30, "Set the token") }),
      events: [{ kind: "created", at: 10, actorRole: "coordinator" }],
      checklist: [
        { id: "c1", text: "Write the test", doneAt: 20 },
        { id: "c2", text: "Make it pass", doneAt: null },
      ],
    });

    expect(page).toEqual({
      project: { id: "p1", name: "Alpha", slug: "alpha" },
      feature: { id: "f1", title: "Item f1" },
      lane: { id: "l1", slug: "lane-a", name: "Lane A" },
      repo: "example",
      task: {
        id: "t1",
        title: "Task t1",
        status: "in_progress",
        description: "Use the staging key",
        prUrl: null,
        chatUrl: "https://chat.example.com/1",
        isFlagged: true,
        flag: { reason: "Set the token", raisedAt: 30 },
        createdAt: 10,
        finishedAt: null,
      },
      checklist: [
        { id: "c1", text: "Write the test", doneAt: 20 },
        { id: "c2", text: "Make it pass", doneAt: null },
      ],
      timeline: [
        { kind: "created", at: 10, actorRole: "coordinator" },
        { kind: "flag_raised", at: 30, actorRole: null },
      ],
    });
  });

  it("says who wrote each event, GitHub included, and no one for the entries filled in from stored times", () => {
    const page = shapeTask({
      task: taskFields({ status: "done", createdAt: 5, movedAt: 40, finishedAt: 40 }),
      events: [
        { kind: "pr_opened", at: 20, actorRole: "github" },
        { kind: "pr_updated", at: 30, actorRole: "engineer" },
      ],
    });

    expect(page.timeline).toEqual([
      { kind: "created", at: 5, actorRole: null },
      { kind: "pr_opened", at: 20, actorRole: "github" },
      { kind: "pr_updated", at: 30, actorRole: "engineer" },
      { kind: "finished", at: 40, actorRole: null },
    ]);
  });

  it("shows when a task from before the events was created, beside the events it does have", () => {
    const page = shapeTask({ task: taskFields({ status: "pr_open", createdAt: 5, movedAt: 20 }), events: [{ kind: "pr_opened", at: 20, actorRole: "coordinator" }] });

    expect(kindsAndTimes(page)).toEqual([
      ["created", 5],
      ["pr_opened", 20],
    ]);
  });

  it("fills in the move of a task with no events from its stored times", () => {
    expect(kindsAndTimes(shapeTask({ task: taskFields({ status: "pr_open", createdAt: 5, movedAt: 20 }) }))).toEqual([
      ["created", 5],
      ["pr_opened", 20],
    ]);
    expect(kindsAndTimes(shapeTask({ task: taskFields({ status: "done", createdAt: 5, movedAt: 30, finishedAt: 30 }) }))).toEqual([
      ["created", 5],
      ["finished", 30],
    ]);
    expect(kindsAndTimes(shapeTask({ task: taskFields({ status: "cancelled", createdAt: 5, movedAt: 30, finishedAt: 30 }) }))).toEqual([
      ["created", 5],
      ["cancelled", 30],
    ]);
  });

  it("does not repeat a move that has its event, and keeps the event order on equal times", () => {
    const page = shapeTask({
      task: taskFields({ status: "done", createdAt: 5, movedAt: 40, finishedAt: 40, ...flag(15) }),
      events: [
        { kind: "created", at: 5, actorRole: "coordinator" },
        { kind: "updated", at: 20, actorRole: "coordinator" },
        { kind: "pr_opened", at: 20, actorRole: "github" },
        { kind: "pr_updated", at: 30, actorRole: "github" },
        { kind: "finished", at: 40, actorRole: "github" },
      ],
    });

    expect(kindsAndTimes(page)).toEqual([
      ["created", 5],
      ["flag_raised", 15],
      ["updated", 20],
      ["pr_opened", 20],
      ["pr_updated", 30],
      ["finished", 40],
    ]);
  });
});
