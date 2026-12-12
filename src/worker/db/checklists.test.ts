import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { connectMcp, issueToken } from "../test/mcp";
import { planChecklist, writeChecklist } from "./checklists";
import { createDb } from "./client";

const CHAT = "https://chat.example.com/room/1";

let counter = 0;
function unique(prefix: string) {
  counter += 1;
  return `${prefix}-${counter}`;
}

async function idOf(outcome: Promise<{ data: Record<string, unknown> }>) {
  const { id } = (await outcome).data;
  if (typeof id !== "string") throw new Error("the tool did not return an id");
  return id;
}

/** A task with the checklist `texts`, made through the tools as a coordinator would. */
async function taskWithChecklist(texts: string[]) {
  const slug = unique("example");
  const frontDesk = await connectMcp(await issueToken(unique("example-front_desk"), "front_desk"));
  const projectId = await idOf(frontDesk.call("create_project", { name: "Example", slug }));
  const itemId = await idOf(frontDesk.call("create_backlog_item", { project_id: projectId, title: "Item", chat_url: CHAT }));
  const coordinator = await connectMcp(await issueToken(unique("example-coordinator"), "coordinator", [slug]));
  const laneId = await idOf(coordinator.call("create_lane", { backlog_item_id: itemId, name: "Lane", slug: "lane", repo: "example" }));
  const taskId = await idOf(coordinator.call("create_task", { lane_id: laneId, title: "Task", chat_url: CHAT }));
  await coordinator.call("set_checklist", { task_id: taskId, items: texts });
  return taskId;
}

async function storedState(taskId: string) {
  const [items, events] = await env.DB.batch([
    env.DB.prepare("SELECT id, position, text, done_at FROM task_checklist_items WHERE task_id = ?1 ORDER BY position").bind(taskId),
    env.DB.prepare("SELECT kind FROM task_events WHERE task_id = ?1").bind(taskId),
  ]);
  return { items: items?.results, events: events?.results };
}

const item = (id: string, text: string, doneAt: number | null = null) => ({ id, text, doneAt });

describe("planChecklist", () => {
  it("is unchanged only for the same texts in the same order, ticked or not", () => {
    expect(planChecklist([item("a", "One", 5), item("b", "Two")], ["One", "Two"])).toEqual({ kind: "unchanged" });
    expect(planChecklist([], [])).toEqual({ kind: "unchanged" });
    expect(planChecklist([item("a", "One"), item("b", "Two")], ["Two", "One"]).kind).toBe("set");
  });

  it("matches ticked items to equal texts as a multiset, first unused text first, and inserts the rest", () => {
    const current = [item("a", "Run", 5), item("b", "Run"), item("c", "Ship", 6), item("d", "Run", 7)];

    expect(planChecklist(current, ["Ship", "Run", "New", "Run"])).toEqual({
      kind: "set",
      keep: [
        { id: "a", position: 1 },
        { id: "c", position: 0 },
        { id: "d", position: 3 },
      ],
      insert: [{ text: "New", position: 2 }],
    });
  });

  it("is a conflict when a ticked item has no equal text left", () => {
    expect(planChecklist([item("a", "Run", 5), item("b", "Run", 6)], ["Run"])).toEqual({ kind: "conflict" });
  });
});

describe("writeChecklist", () => {
  it("writes nothing, not even an event, when the checklist moved on since it was read", async () => {
    const taskId = await taskWithChecklist(["First", "Second"]);
    const before = await storedState(taskId);
    const plan = planChecklist([], ["Replacement"]);
    if (plan.kind !== "set") throw new Error("expected a plan that sets items");
    const db = createDb(env.DB);

    // set_checklist above moved the rev from 0 to 1.
    expect(await writeChecklist(db, { kind: "all" }, "coordinator", { taskId, plan, readRev: 0 })).toBe(false);
    expect(await storedState(taskId)).toEqual(before);

    expect(await writeChecklist(db, { kind: "all" }, "coordinator", { taskId, plan, readRev: 1 })).toBe(true);
    expect((await storedState(taskId)).items).toEqual([{ id: expect.any(String), position: 0, text: "Replacement", done_at: null }]);
  });
});
