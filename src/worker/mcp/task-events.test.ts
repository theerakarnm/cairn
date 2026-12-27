import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { connectMcp, issueToken } from "../test/mcp";

type Role = "front_desk" | "ba" | "coordinator" | "engineer";
type TaskEvent = { kind: string; at: number; actor_role: string; note: string | null };
type TaskRead = Record<string, unknown> & { description: string | null; events: TaskEvent[] };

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
const PR = "https://git.example.com/example/repo/pull/1";

/** Two projects, each with a lane and a task. The coordinator is bound to project A only. */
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
  const laneB = await idOf(coordinatorB.call("create_lane", { backlog_item_id: itemB, name: "Lane B", slug: "lane-b", repo: "example" }));
  const taskA = await idOf(coordinatorA.call("create_task", { lane_id: laneA, title: "Task A", chat_url: CHAT }));
  const taskB = await idOf(coordinatorB.call("create_task", { lane_id: laneB, title: "Task B", chat_url: CHAT }));
  return { frontDesk, coordinatorA, laneA, taskA, taskB };
}

async function readTask(reader: Awaited<ReturnType<typeof bot>>, taskId: string) {
  const read = await reader.call("get_task", { task_id: taskId });
  expect(read.isError).toBe(false);
  return read.data as TaskRead;
}

const kindsOf = (task: TaskRead) => task.events.map((event) => event.kind);

describe("update_task", () => {
  it.each(["front_desk", "ba", "engineer"] as const)("is unknown to %s", async (role) => {
    const caller = await bot(role);

    expect(await caller.toolNames()).not.toContain("update_task");
    await expect(caller.call("update_task", { task_id: "missing", title: "x" })).rejects.toThrow("Tool update_task not found");
  });

  it("is a coordinator tool", async () => {
    expect(await (await bot("coordinator")).toolNames()).toContain("update_task");
  });

  it("changes the title and description, and writes one updated event that names the fields, never their text", async () => {
    const world = await buildWorld();

    const result = await world.coordinatorA.call("update_task", { task_id: world.taskA, title: "  New title ", description: "Secret detail" });

    expect(result.data).toEqual({ outcome: "updated" });
    const task = await readTask(world.coordinatorA, world.taskA);
    expect(task).toMatchObject({ title: "New title", description: "Secret detail" });
    expect(kindsOf(task)).toEqual(["created", "updated"]);
    expect(task.events[1]).toEqual({ kind: "updated", at: expect.any(Number), actor_role: "coordinator", note: "title,description" });
  });

  it("names only the fields that changed", async () => {
    const world = await buildWorld();

    await world.coordinatorA.call("update_task", { task_id: world.taskA, title: "Task A", description: "Detail" });

    expect((await readTask(world.coordinatorA, world.taskA)).events[1]).toMatchObject({ kind: "updated", note: "description" });
  });

  it("answers unchanged and writes no event when nothing differs", async () => {
    const world = await buildWorld();
    await world.coordinatorA.call("update_task", { task_id: world.taskA, description: "Detail" });

    expect((await world.coordinatorA.call("update_task", { task_id: world.taskA, title: "Task A", description: " Detail " })).data).toEqual({
      outcome: "unchanged",
    });
    expect(kindsOf(await readTask(world.coordinatorA, world.taskA))).toEqual(["created", "updated"]);
  });

  it("clears the description with null or a blank string", async () => {
    const world = await buildWorld();

    for (const cleared of [null, "   "]) {
      await world.coordinatorA.call("update_task", { task_id: world.taskA, description: "Detail" });
      expect((await world.coordinatorA.call("update_task", { task_id: world.taskA, description: cleared })).data).toEqual({ outcome: "updated" });
      expect((await readTask(world.coordinatorA, world.taskA)).description).toBeNull();
    }
  });

  it("works on a finished task", async () => {
    const world = await buildWorld();
    await world.coordinatorA.call("finish_task", { task_id: world.taskA });

    expect((await world.coordinatorA.call("update_task", { task_id: world.taskA, title: "Renamed" })).data).toEqual({ outcome: "updated" });
  });

  it("answers a task of another project exactly as a missing one, and writes nothing", async () => {
    const world = await buildWorld();

    const foreign = await world.coordinatorA.call("update_task", { task_id: world.taskB, title: "Intruder", description: "Intruder" });
    const missing = await world.coordinatorA.call("update_task", { task_id: "missing", title: "Intruder", description: "Intruder" });

    expect(foreign).toEqual(missing);
    expect(foreign.data).toEqual({ error: { code: "not_found", message: "task not found" } });
    const taskB = await readTask(world.frontDesk, world.taskB);
    expect(taskB).toMatchObject({ title: "Task B", description: null });
    expect(kindsOf(taskB)).toEqual(["created"]);
  });

  it.each([
    ["no field to change", {}],
    ["a blank title", { title: "  " }],
    ["a title over 200 characters", { title: "x".repeat(201) }],
    ["a description over 10000 characters", { description: "x".repeat(10001) }],
    ["an unknown argument", { title: "x", status: "done" }],
  ])("refuses %s and changes nothing", async (_label, args) => {
    const world = await buildWorld();

    expect((await world.coordinatorA.call("update_task", { task_id: world.taskA, ...args })).isError).toBe(true);

    const task = await readTask(world.coordinatorA, world.taskA);
    expect(task).toMatchObject({ title: "Task A", description: null });
    expect(kindsOf(task)).toEqual(["created"]);
  });
});

describe("task events", () => {
  it("writes created when a task is made, at its created_at, with the description", async () => {
    const world = await buildWorld();
    const id = await idOf(world.coordinatorA.call("create_task", { lane_id: world.laneA, title: "Described", chat_url: CHAT, description: " Do it well " }));

    const task = await readTask(world.coordinatorA, id);

    expect(task.description).toBe("Do it well");
    expect(task.events).toEqual([{ kind: "created", at: task.created_at, actor_role: "coordinator", note: null }]);
  });

  it("writes pr_opened, pr_updated and finished at the time of each move", async () => {
    const world = await buildWorld();

    await world.coordinatorA.call("open_pr", { task_id: world.taskA, pr_url: PR });
    const opened = await readTask(world.coordinatorA, world.taskA);
    await world.coordinatorA.call("open_pr", { task_id: world.taskA, pr_url: PR });
    await world.coordinatorA.call("open_pr", { task_id: world.taskA, pr_url: `${PR}0` });
    await world.coordinatorA.call("finish_task", { task_id: world.taskA });
    await world.coordinatorA.call("finish_task", { task_id: world.taskA });
    const finished = await readTask(world.coordinatorA, world.taskA);

    expect(kindsOf(finished)).toEqual(["created", "pr_opened", "pr_updated", "finished"]);
    expect(finished.events.every((event) => event.actor_role === "coordinator" && event.note === null)).toBe(true);
    expect(finished.events[1]?.at).toBe(opened.moved_at);
    expect(finished.events[3]?.at).toBe(finished.finished_at);
  });

  it("writes cancelled", async () => {
    const world = await buildWorld();

    await world.coordinatorA.call("cancel_task", { task_id: world.taskA });

    const task = await readTask(world.coordinatorA, world.taskA);
    expect(task.events.map((event) => [event.kind, event.at])).toEqual([
      ["created", task.created_at],
      ["cancelled", task.finished_at],
    ]);
  });

  it("writes nothing for a conflict, a missing task or a task of another project", async () => {
    const world = await buildWorld();
    await world.coordinatorA.call("finish_task", { task_id: world.taskA });

    expect((await world.coordinatorA.call("cancel_task", { task_id: world.taskA })).isError).toBe(true);
    expect((await world.coordinatorA.call("open_pr", { task_id: world.taskA, pr_url: PR })).isError).toBe(true);
    for (const taskId of [world.taskB, "missing"]) {
      expect((await world.coordinatorA.call("open_pr", { task_id: taskId, pr_url: PR })).isError).toBe(true);
      expect((await world.coordinatorA.call("finish_task", { task_id: taskId })).isError).toBe(true);
    }

    expect(kindsOf(await readTask(world.coordinatorA, world.taskA))).toEqual(["created", "finished"]);
    expect(kindsOf(await readTask(world.frontDesk, world.taskB))).toEqual(["created"]);
  });

  it("lists events oldest first, and by write order when they share a time", async () => {
    const world = await buildWorld();
    await world.coordinatorA.call("open_pr", { task_id: world.taskA, pr_url: PR });
    await world.coordinatorA.call("finish_task", { task_id: world.taskA });
    // Same time for every event, and pr_opened moved before created, so neither order can come from timing.
    await env.DB.prepare("UPDATE task_events SET at = 5 WHERE task_id = ?1").bind(world.taskA).run();
    await env.DB.prepare("UPDATE task_events SET at = 1 WHERE task_id = ?1 AND kind = 'pr_opened'").bind(world.taskA).run();

    expect(kindsOf(await readTask(world.coordinatorA, world.taskA))).toEqual(["pr_opened", "created", "finished"]);
  });
});
