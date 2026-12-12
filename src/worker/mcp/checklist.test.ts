import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { connectMcp, issueToken } from "../test/mcp";

type Role = "front_desk" | "ba" | "coordinator" | "engineer";
type Bot = Awaited<ReturnType<typeof bot>>;
type ChecklistItem = { id: string; position: number; text: string; done_at: number | null; done_by_role: string | null };
type TaskEvent = { kind: string; at: number; actor_role: string; note: string | null };
type TaskRead = { checklist: ChecklistItem[]; events: TaskEvent[] };

let counter = 0;
function unique(prefix: string) {
  counter += 1;
  return `${prefix}-${counter}`;
}

async function bot(role: Role, projectSlugs: string[] = []) {
  return connectMcp(await issueToken(unique(`example-${role}`), role, projectSlugs));
}

async function idOf(outcome: Promise<{ data: Record<string, unknown> }>) {
  const { id } = (await outcome).data;
  if (typeof id !== "string") throw new Error("the tool did not return an id");
  return id;
}

const CHAT = "https://chat.example.com/room/1";

/** Two projects, each with a lane and a task; project A has a second lane. Coordinators and engineers are bound to one project. */
async function buildWorld() {
  const frontDesk = await bot("front_desk");
  const slugA = unique("example-a");
  const slugB = unique("example-b");
  const projectA = await idOf(frontDesk.call("create_project", { name: "Example A", slug: slugA }));
  const projectB = await idOf(frontDesk.call("create_project", { name: "Example B", slug: slugB }));
  const itemA = await idOf(frontDesk.call("create_backlog_item", { project_id: projectA, title: "Item A", chat_url: CHAT }));
  const itemB = await idOf(frontDesk.call("create_backlog_item", { project_id: projectB, title: "Item B", chat_url: CHAT }));
  const coordinatorA = await bot("coordinator", [slugA]);
  const coordinatorB = await bot("coordinator", [slugB]);
  const laneA = await idOf(coordinatorA.call("create_lane", { backlog_item_id: itemA, name: "Lane A", slug: "lane-a", repo: "example" }));
  const otherLaneA = await idOf(coordinatorA.call("create_lane", { backlog_item_id: itemA, name: "Other lane A", slug: "lane-a2", repo: "example" }));
  const laneB = await idOf(coordinatorB.call("create_lane", { backlog_item_id: itemB, name: "Lane B", slug: "lane-b", repo: "example" }));
  const taskA = await idOf(coordinatorA.call("create_task", { lane_id: laneA, title: "Task A", chat_url: CHAT }));
  const taskB = await idOf(coordinatorB.call("create_task", { lane_id: laneB, title: "Task B", chat_url: CHAT }));
  return {
    frontDesk,
    coordinatorA,
    coordinatorB,
    engineer: await bot("engineer", [slugA]),
    otherEngineer: await bot("engineer", [slugA]),
    laneA,
    otherLaneA,
    laneB,
    taskA,
    taskB,
  };
}

async function readTask(reader: Bot, taskId: string) {
  const read = await reader.call("get_task", { task_id: taskId });
  expect(read.isError).toBe(false);
  return read.data as TaskRead;
}

const kindsOf = (task: TaskRead) => task.events.map((event) => event.kind);

function claim(engineer: Bot, laneId: string) {
  return engineer.call("claim_lane", { lane_id: laneId, model: "example-model", effort: "high" });
}

/** Sets the checklist of task A and has the engineer hold lane A, as a run would. */
async function claimedWorld(texts: string[]) {
  const world = await buildWorld();
  expect((await world.coordinatorA.call("set_checklist", { task_id: world.taskA, items: texts })).data).toEqual({ outcome: "set" });
  expect((await claim(world.engineer, world.laneA)).isError).toBe(false);
  const { checklist } = await readTask(world.coordinatorA, world.taskA);
  return { ...world, checklist };
}

function itemAt(checklist: ChecklistItem[], index: number) {
  const item = checklist[index];
  if (!item) throw new Error(`no checklist item at ${index}`);
  return item;
}

// Each test starts with an empty run lock, so one test cannot leave the machine busy for the next.
beforeEach(async () => {
  await env.DB.prepare("DELETE FROM runner").run();
});

describe("checklist tools per role", () => {
  it.each(["front_desk", "ba", "engineer"] as const)("hides set_checklist from %s", async (role) => {
    const caller = await bot(role);

    expect(await caller.toolNames()).not.toContain("set_checklist");
    await expect(caller.call("set_checklist", { task_id: "missing", items: [] })).rejects.toThrow("Tool set_checklist not found");
  });

  it.each(["front_desk", "ba", "coordinator"] as const)("hides tick_item from %s", async (role) => {
    const caller = await bot(role);

    expect(await caller.toolNames()).not.toContain("tick_item");
    await expect(caller.call("tick_item", { task_id: "missing", item_id: "missing" })).rejects.toThrow("Tool tick_item not found");
  });

  it("gives set_checklist to the coordinator and tick_item to the engineer", async () => {
    expect(await (await bot("coordinator")).toolNames()).toContain("set_checklist");
    expect(await (await bot("engineer")).toolNames()).toContain("tick_item");
  });
});

describe("set_checklist", () => {
  it("creates the items in order and writes one checklist_set event with the count, never the text", async () => {
    const world = await buildWorld();

    const result = await world.coordinatorA.call("set_checklist", { task_id: world.taskA, items: [" Write the test ", "Make it pass"] });

    expect(result.data).toEqual({ outcome: "set" });
    const task = await readTask(world.coordinatorA, world.taskA);
    expect(task.checklist).toEqual([
      { id: expect.any(String), position: 0, text: "Write the test", done_at: null, done_by_role: null },
      { id: expect.any(String), position: 1, text: "Make it pass", done_at: null, done_by_role: null },
    ]);
    expect(kindsOf(task)).toEqual(["created", "checklist_set"]);
    expect(task.events[1]).toEqual({ kind: "checklist_set", at: expect.any(Number), actor_role: "coordinator", note: "2 items" });
  });

  it("keeps a ticked item's id and tick where it moves, and replaces every unticked item with a new one", async () => {
    const world = await claimedWorld(["First", "Second", "Third"]);
    const [first, second] = [itemAt(world.checklist, 0), itemAt(world.checklist, 1)];
    await world.engineer.call("tick_item", { task_id: world.taskA, item_id: second.id });
    const ticked = itemAt((await readTask(world.coordinatorA, world.taskA)).checklist, 1);

    const result = await world.coordinatorA.call("set_checklist", { task_id: world.taskA, items: ["New", "Second", "First"] });

    expect(result.data).toEqual({ outcome: "set" });
    const { checklist } = await readTask(world.coordinatorA, world.taskA);
    expect(checklist).toEqual([
      { id: expect.any(String), position: 0, text: "New", done_at: null, done_by_role: null },
      { id: second.id, position: 1, text: "Second", done_at: ticked.done_at, done_by_role: "engineer" },
      { id: expect.any(String), position: 2, text: "First", done_at: null, done_by_role: null },
    ]);
    expect(ticked.done_at).toEqual(expect.any(Number));
    expect(itemAt(checklist, 2).id).not.toBe(first.id);
  });

  it.each([
    ["drops a ticked item", ["Second"]],
    ["changes the text of a ticked item, even to fix a typo", ["First.", "Second"]],
  ])("refuses a list that %s, and writes nothing", async (_label, items) => {
    const world = await claimedWorld(["First", "Second"]);
    await world.engineer.call("tick_item", { task_id: world.taskA, item_id: itemAt(world.checklist, 0).id });
    const before = await readTask(world.coordinatorA, world.taskA);

    const result = await world.coordinatorA.call("set_checklist", { task_id: world.taskA, items });

    expect(result.data).toEqual({ error: { code: "conflict", message: "ticked_item_missing" } });
    expect(await readTask(world.coordinatorA, world.taskA)).toEqual(before);
  });

  it("answers unchanged and writes no event for the same items in the same order", async () => {
    const world = await buildWorld();
    await world.coordinatorA.call("set_checklist", { task_id: world.taskA, items: ["First", "Second"] });
    const before = await readTask(world.coordinatorA, world.taskA);

    expect((await world.coordinatorA.call("set_checklist", { task_id: world.taskA, items: ["First ", "Second"] })).data).toEqual({ outcome: "unchanged" });
    expect(await readTask(world.coordinatorA, world.taskA)).toEqual(before);
  });

  it("removes every unticked item with an empty list", async () => {
    const world = await buildWorld();
    await world.coordinatorA.call("set_checklist", { task_id: world.taskA, items: ["First", "Second"] });

    expect((await world.coordinatorA.call("set_checklist", { task_id: world.taskA, items: [] })).data).toEqual({ outcome: "set" });
    const task = await readTask(world.coordinatorA, world.taskA);
    expect(task.checklist).toEqual([]);
    expect(task.events.at(-1)).toMatchObject({ kind: "checklist_set", note: "0 items" });
  });

  it("answers a task of another project exactly as a missing one, and writes nothing", async () => {
    const world = await buildWorld();

    const foreign = await world.coordinatorA.call("set_checklist", { task_id: world.taskB, items: ["Intruder"] });
    const missing = await world.coordinatorA.call("set_checklist", { task_id: "missing", items: ["Intruder"] });

    expect(foreign).toEqual(missing);
    expect(foreign.data).toEqual({ error: { code: "not_found", message: "task not found" } });
    const taskB = await readTask(world.frontDesk, world.taskB);
    expect(taskB.checklist).toEqual([]);
    expect(kindsOf(taskB)).toEqual(["created"]);
  });

  it.each([
    ["more than 30 items", { items: Array.from({ length: 31 }, (_, index) => `Item ${index}`) }],
    ["a blank item", { items: ["First", "  "] }],
    ["an item over 200 characters", { items: ["x".repeat(201)] }],
    ["no items argument", {}],
    ["an unknown argument", { items: ["First"], done: true }],
  ])("refuses %s and writes nothing", async (_label, args) => {
    const world = await buildWorld();

    expect((await world.coordinatorA.call("set_checklist", { task_id: world.taskA, ...args })).isError).toBe(true);

    const task = await readTask(world.coordinatorA, world.taskA);
    expect(task.checklist).toEqual([]);
    expect(kindsOf(task)).toEqual(["created"]);
  });
});

describe("tick_item", () => {
  it("ticks an item of the claimed lane's task, records the engineer, and writes one checklist_ticked event naming its place", async () => {
    const world = await claimedWorld(["First", "Second"]);
    const second = itemAt(world.checklist, 1);

    const result = await world.engineer.call("tick_item", { task_id: world.taskA, item_id: second.id });

    expect(result.data).toEqual({ outcome: "ticked" });
    const task = await readTask(world.coordinatorA, world.taskA);
    expect(task.checklist).toEqual([itemAt(world.checklist, 0), { ...second, done_at: expect.any(Number), done_by_role: "engineer" }]);
    expect(kindsOf(task)).toEqual(["created", "checklist_set", "checklist_ticked"]);
    expect(task.events[2]).toEqual({ kind: "checklist_ticked", at: itemAt(task.checklist, 1).done_at, actor_role: "engineer", note: "item 2" });
  });

  type ClaimedWorld = Awaited<ReturnType<typeof claimedWorld>>;

  /** Each case changes who holds which lane, then names the bot that tries the tick. */
  const unclaimed: [string, (world: ClaimedWorld) => Promise<Bot>][] = [
    [
      "no one holds the lane",
      async (world) => {
        await env.DB.prepare("DELETE FROM runner").run();
        return world.engineer;
      },
    ],
    ["another engineer holds the lane", async (world) => world.otherEngineer],
    [
      "the engineer's lease has lapsed",
      async (world) => {
        await env.DB.prepare("UPDATE runner SET lease_expires_at = 1 WHERE id = 1").run();
        return world.engineer;
      },
    ],
    [
      "the engineer holds another lane",
      async (world) => {
        await env.DB.prepare("DELETE FROM runner").run();
        expect((await claim(world.engineer, world.otherLaneA)).isError).toBe(false);
        return world.engineer;
      },
    ],
  ];

  it.each(unclaimed)("answers not_claimed when %s, and ticks nothing", async (_label, arrange) => {
    const world = await claimedWorld(["First"]);
    const caller = await arrange(world);
    const before = await readTask(world.coordinatorA, world.taskA);

    const result = await caller.call("tick_item", { task_id: world.taskA, item_id: itemAt(world.checklist, 0).id });

    expect(result.data).toEqual({ error: { code: "conflict", message: "not_claimed" } });
    expect(await readTask(world.coordinatorA, world.taskA)).toEqual(before);
  });

  it("answers already_ticked to a second tick, keeping the first tick's time and writing no event", async () => {
    const world = await claimedWorld(["First"]);
    const item = itemAt(world.checklist, 0);
    await world.engineer.call("tick_item", { task_id: world.taskA, item_id: item.id });
    // A fixed time, so a second write of done_at could not go unseen.
    await env.DB.prepare("UPDATE task_checklist_items SET done_at = 5 WHERE id = ?1").bind(item.id).run();

    expect((await world.engineer.call("tick_item", { task_id: world.taskA, item_id: item.id })).data).toEqual({ outcome: "already_ticked" });

    const task = await readTask(world.coordinatorA, world.taskA);
    expect(task.checklist).toEqual([{ ...item, done_at: 5, done_by_role: "engineer" }]);
    expect(kindsOf(task)).toEqual(["created", "checklist_set", "checklist_ticked"]);
  });

  it("answers not_found for an unticked item that set_checklist has since replaced", async () => {
    const world = await claimedWorld(["First"]);
    await world.coordinatorA.call("set_checklist", { task_id: world.taskA, items: ["First", "Second"] });
    const before = await readTask(world.coordinatorA, world.taskA);

    const result = await world.engineer.call("tick_item", { task_id: world.taskA, item_id: itemAt(world.checklist, 0).id });

    expect(result.data).toEqual({ error: { code: "not_found", message: "checklist item not found" } });
    expect(await readTask(world.coordinatorA, world.taskA)).toEqual(before);
  });

  it("answers an item of another project exactly as a missing one, and ticks nothing", async () => {
    const world = await claimedWorld(["First"]);
    await world.coordinatorB.call("set_checklist", { task_id: world.taskB, items: ["Foreign"] });
    const foreignItem = itemAt((await readTask(world.frontDesk, world.taskB)).checklist, 0);

    const foreign = await world.engineer.call("tick_item", { task_id: world.taskB, item_id: foreignItem.id });
    const missing = await world.engineer.call("tick_item", { task_id: "missing", item_id: "missing" });
    const wrongTask = await world.engineer.call("tick_item", { task_id: world.taskA, item_id: foreignItem.id });

    expect(foreign).toEqual(missing);
    expect(wrongTask).toEqual(missing);
    expect(missing.data).toEqual({ error: { code: "not_found", message: "checklist item not found" } });
    const taskB = await readTask(world.frontDesk, world.taskB);
    expect(taskB.checklist).toEqual([foreignItem]);
    expect(kindsOf(taskB)).toEqual(["created", "checklist_set"]);
  });
});
