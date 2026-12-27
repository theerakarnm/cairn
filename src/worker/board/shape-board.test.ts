import { describe, expect, it } from "vitest";
import type { BoardRows } from "../db/board";
import { DONE_LIMIT, shapeBoard } from "./shape-board";

type ProjectRow = BoardRows["projects"][number];
type ItemRow = BoardRows["backlogItems"][number];
type LaneRow = BoardRows["lanes"][number];
type TaskRow = BoardRows["tasks"][number];

const project = (id: string, name: string): ProjectRow => ({ id, name });

const item = (id: string, over: Partial<ItemRow> = {}): ItemRow => ({
  id,
  projectId: "p1",
  title: `Item ${id}`,
  column: "queue",
  chatUrl: `https://chat.example.com/${id}`,
  flagReason: null,
  flagChatUrl: null,
  flagRaisedAt: null,
  movedAt: 1000,
  ...over,
});

const lane = (id: string, backlogItemId: string, name = `lane-${id}`, over: Partial<LaneRow> = {}): LaneRow => ({ id, backlogItemId, name, worktreePath: null, lastWipAt: null, ...over });

const task = (id: string, laneId: string, over: Partial<TaskRow> = {}): TaskRow => ({
  id,
  laneId,
  projectId: "p1",
  title: `Task ${id}`,
  status: "in_progress",
  prUrl: null,
  finishedAt: null,
  chatUrl: `https://chat.example.com/${id}`,
  flagReason: null,
  flagChatUrl: null,
  flagRaisedAt: null,
  movedAt: 1000,
  ...over,
});

const flag = (raisedAt: number) => ({ flagReason: "Needs a decision", flagChatUrl: "https://chat.example.com/desk", flagRaisedAt: raisedAt });

function rows(over: Partial<BoardRows>): BoardRows {
  return { projects: [project("p1", "Alpha")], backlogItems: [], lanes: [], tasks: [], ...over };
}

function firstProject(board: ReturnType<typeof shapeBoard>) {
  const [first] = board.projects;
  if (!first) throw new Error("no project");
  return first;
}

describe("projects", () => {
  it("lists every project by name then id, including empty ones", () => {
    const board = shapeBoard(rows({ projects: [project("p3", "Beta"), project("p2", "Beta"), project("p1", "Alpha")] }));

    expect(board.projects.map((entry) => entry.id)).toEqual(["p1", "p2", "p3"]);
    expect(board.projects.every((entry) => entry.queue.length + entry.spec.length + entry.inProgress.length + entry.prOpen.length === 0)).toBe(true);
  });
});

describe("queue and spec", () => {
  it("puts items without lanes in their column, newest move first, ties by id desc", () => {
    const board = shapeBoard(
      rows({
        backlogItems: [
          item("a", { movedAt: 5 }),
          item("b", { movedAt: 9 }),
          item("c", { movedAt: 5 }),
          item("d", { column: "spec", movedAt: 1 }),
        ],
      }),
    );

    const { queue, spec } = firstProject(board);
    expect(queue.map((card) => card.id)).toEqual(["b", "c", "a"]);
    expect(spec.map((card) => card.id)).toEqual(["d"]);
    expect(queue[0]).toEqual({ id: "b", title: "Item b", chatUrl: "https://chat.example.com/b", isFlagged: false });
  });

  it("drops an item once it has a lane", () => {
    const board = shapeBoard(rows({ backlogItems: [item("a"), item("b")], lanes: [lane("l1", "a")] }));

    expect(firstProject(board).queue.map((card) => card.id)).toEqual(["b"]);
  });
});

describe("task columns", () => {
  const base = rows({
    backlogItems: [item("a", { title: "Group A" }), item("b", { title: "Group B" })],
    lanes: [lane("la1", "a", "api"), lane("la2", "a", "ui"), lane("lb1", "b", "docs")],
  });

  it("lists open tasks flat per column, each with its backlog item title and lane name", () => {
    const board = shapeBoard({
      ...base,
      tasks: [task("t1", "la1", { movedAt: 10 }), task("t2", "la2", { movedAt: 20 }), task("t3", "lb1", { movedAt: 15, status: "pr_open", prUrl: "https://github.com/example/r/pull/1" })],
    });

    const { inProgress, prOpen } = firstProject(board);
    expect(inProgress).toEqual([
      { id: "t2", title: "Task t2", backlogTitle: "Group A", laneName: "ui", chatUrl: "https://chat.example.com/t2", prUrl: null, isFlagged: false, worktreePath: null, checkpointAt: null },
      { id: "t1", title: "Task t1", backlogTitle: "Group A", laneName: "api", chatUrl: "https://chat.example.com/t1", prUrl: null, isFlagged: false, worktreePath: null, checkpointAt: null },
    ]);
    expect(prOpen.map((card) => [card.id, card.backlogTitle])).toEqual([["t3", "Group B"]]);
    expect(prOpen[0]?.prUrl).toBe("https://github.com/example/r/pull/1");
  });

  it("carries the worktree path and last checkpoint time of the task's lane", () => {
    const board = shapeBoard(
      rows({ backlogItems: [item("a")], lanes: [lane("l1", "a", "api", { worktreePath: "~/wt/example/api", lastWipAt: 77 })], tasks: [task("t1", "l1")] }),
    );

    expect(firstProject(board).inProgress[0]).toMatchObject({ worktreePath: "~/wt/example/api", checkpointAt: 77 });
  });

  it("puts the most recently moved task on top across backlog items, ties by id desc", () => {
    const board = shapeBoard({
      ...base,
      tasks: [task("t1", "la1", { movedAt: 10 }), task("t2", "lb1", { movedAt: 10 }), task("t0", "la2", { movedAt: 3 }), task("t5", "lb1", { movedAt: 7 })],
    });

    expect(firstProject(board).inProgress.map((card) => card.id)).toEqual(["t2", "t1", "t5", "t0"]);
  });

  it("keeps done and cancelled tasks out of the columns, and a backlog item with only those out of the board", () => {
    const board = shapeBoard({
      ...base,
      tasks: [task("t1", "la1", { status: "done", finishedAt: 5 }), task("t2", "lb1", { status: "cancelled", finishedAt: 6 })],
    });

    const only = firstProject(board);
    expect([only.queue, only.spec, only.inProgress, only.prOpen].every((column) => column.length === 0)).toBe(true);
  });

  it("marks a flagged task and keeps it in its column", () => {
    const board = shapeBoard({ ...base, tasks: [task("t1", "la1", flag(50))] });

    expect(firstProject(board).inProgress[0]?.isFlagged).toBe(true);
  });
});

describe("flagged", () => {
  it("pins every flagged card, newest flag first, ties by id desc, and keeps it in its column", () => {
    const board = shapeBoard(
      rows({
        backlogItems: [item("a", { ...flag(10) }), item("b", { column: "spec", ...flag(30) })],
      }),
    );

    expect(board.flagged.map((card) => card.id)).toEqual(["b", "a"]);
    expect(firstProject(board).queue[0]).toMatchObject({ id: "a", isFlagged: true });
    expect(board.flagged[0]).toEqual({
      kind: "backlog_item",
      id: "b",
      title: "Item b",
      projectName: "Alpha",
      status: "spec",
      hasLanes: false,
      laneNames: [],
      reason: "Needs a decision",
      chatUrl: "https://chat.example.com/b",
      flagChatUrl: "https://chat.example.com/desk",
    });
  });

  it("breaks equal flag times by id desc across kinds", () => {
    const board = shapeBoard(
      rows({
        backlogItems: [item("a", flag(10))],
        lanes: [lane("l1", "a")],
        tasks: [task("t1", "l1", flag(10))],
      }),
    );

    expect(board.flagged.map((card) => card.id)).toEqual(["t1", "a"]);
  });

  it("pins a flagged backlog item that has lanes, marks it hasLanes and shows it in no column", () => {
    const board = shapeBoard(rows({ backlogItems: [item("a", flag(10))], lanes: [lane("l1", "a")] }));

    expect(board.flagged[0]).toMatchObject({ kind: "backlog_item", id: "a", hasLanes: true, laneNames: ["lane-l1"], chatUrl: "https://chat.example.com/a" });
    expect(firstProject(board).queue).toEqual([]);
  });

  it("gives a flagged task its lane and its own chat link", () => {
    const board = shapeBoard(rows({ backlogItems: [item("a")], lanes: [lane("l1", "a", "api")], tasks: [task("t1", "l1", flag(10))] }));

    expect(board.flagged[0]).toMatchObject({ kind: "task", laneName: "api", chatUrl: "https://chat.example.com/t1" });
  });

  it("shows an item with lanes but no tasks nowhere unless it is flagged", () => {
    const plain = shapeBoard(rows({ backlogItems: [item("a")], lanes: [lane("l1", "a")] }));
    expect(plain.flagged).toEqual([]);
    const only = firstProject(plain);
    expect([only.queue, only.spec, only.inProgress, only.prOpen].every((column) => column.length === 0)).toBe(true);
    expect(plain.done).toEqual([]);
  });

  it("pins flagged done and cancelled tasks with their status", () => {
    const board = shapeBoard(
      rows({
        backlogItems: [item("a")],
        lanes: [lane("l1", "a")],
        tasks: [task("t1", "l1", { status: "done", finishedAt: 5, ...flag(20) }), task("t2", "l1", { status: "cancelled", finishedAt: 6, ...flag(10) })],
      }),
    );

    expect(board.flagged.map((card) => [card.kind, card.id, card.status])).toEqual([
      ["task", "t1", "done"],
      ["task", "t2", "cancelled"],
    ]);
    expect(board.flagged[0]).toMatchObject({ projectName: "Alpha" });
  });
});

describe("done", () => {
  it("lists done and cancelled tasks across projects, newest finish first, ties by id desc", () => {
    const board = shapeBoard({
      projects: [project("p1", "Alpha"), project("p2", "Beta")],
      backlogItems: [item("a", { title: "Group A" }), item("b", { projectId: "p2", title: "Group B" })],
      lanes: [lane("l1", "a", "api"), lane("l2", "b", "ui")],
      tasks: [
        task("t1", "l1", { status: "done", finishedAt: 10, prUrl: "https://github.com/example/r/pull/2" }),
        task("t2", "l2", { projectId: "p2", status: "cancelled", finishedAt: 30 }),
        task("t3", "l1", { status: "done", finishedAt: 10 }),
        task("t4", "l1"),
      ],
    });

    expect(board.done.map((entry) => entry.id)).toEqual(["t2", "t3", "t1"]);
    expect(board.done[0]).toEqual({
      id: "t2",
      title: "Task t2",
      projectName: "Beta",
      backlogTitle: "Group B",
      laneName: "ui",
      status: "cancelled",
      finishedAt: 30,
      chatUrl: "https://chat.example.com/t2",
      prUrl: null,
    });
  });
});

describe("done cap", () => {
  it("lists the newest 50, counts them all, and still pins an old flagged one", () => {
    const tasks = Array.from({ length: DONE_LIMIT + 1 }, (_, index) => task(`t${index}`, "l1", { status: "done", finishedAt: index + 1, ...(index === 0 ? flag(5) : {}) }));
    const board = shapeBoard(rows({ backlogItems: [item("a")], lanes: [lane("l1", "a")], tasks }));

    expect(board.done).toHaveLength(DONE_LIMIT);
    expect(board.doneTotal).toBe(DONE_LIMIT + 1);
    expect(board.done.map((entry) => entry.id)).not.toContain("t0");
    expect(board.flagged.map((card) => card.id)).toEqual(["t0"]);
  });
});
