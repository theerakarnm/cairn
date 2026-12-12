import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { connectMcp, issueToken } from "../test/mcp";

type Role = "front_desk" | "ba" | "coordinator" | "engineer";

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

const LANE_KEYS = [
  "attempts",
  "backlog_item_id",
  "branch",
  "created_at",
  "dirty_files",
  "effort",
  "id",
  "last_wip_at",
  "last_wip_sha",
  "model",
  "name",
  "notes",
  "pr_url",
  "project_id",
  "repo",
  "slug",
  "state",
  "state_at",
  "unpushed_commits",
  "worktree_deleted_at",
  "worktree_path",
];

const TASK_KEYS = ["chat_url", "created_at", "finished_at", "flag", "id", "lane_id", "moved_at", "pr_url", "project_id", "status", "title"];

const keysOf = (value: unknown) => Object.keys(value as Record<string, unknown>).sort();

/** Two projects, each with a backlog item, a lane and a task. Every role has a bot; the bound roles are bound to project A only. */
async function buildWorld() {
  const frontDesk = await bot("front_desk");
  const slugA = unique("example-a");
  const slugB = unique("example-b");
  const projectA = await idOf(frontDesk.call("create_project", { name: "Example A", slug: slugA }));
  const projectB = await idOf(frontDesk.call("create_project", { name: "Example B", slug: slugB }));
  const itemA = await idOf(frontDesk.call("create_backlog_item", { project_id: projectA, title: "Item A", chat_url: CHAT }));
  const itemB = await idOf(frontDesk.call("create_backlog_item", { project_id: projectB, title: "Item B", chat_url: CHAT }));

  const coordinator = await bot("coordinator", [slugA]);
  const coordinatorB = await bot("coordinator", [slugB]);
  const laneA = await idOf(coordinator.call("create_lane", { backlog_item_id: itemA, name: "Lane A", slug: "lane-a", repo: "example" }));
  const laneB = await idOf(coordinatorB.call("create_lane", { backlog_item_id: itemB, name: "Lane B", slug: "lane-b", repo: "example" }));
  const taskA = await idOf(coordinator.call("create_task", { lane_id: laneA, title: "Task A", chat_url: CHAT }));
  const taskB = await idOf(coordinatorB.call("create_task", { lane_id: laneB, title: "Task B", chat_url: CHAT }));
  const bots: Record<Role, Awaited<ReturnType<typeof bot>>> = {
    front_desk: frontDesk,
    ba: await bot("ba"),
    coordinator,
    engineer: await bot("engineer", [slugA]),
  };
  return { bots, coordinator, itemA, projectA, projectB, laneA, laneB, taskA, taskB };
}

const ROLES = ["front_desk", "ba", "coordinator", "engineer"] as const;

describe("lane and task reads for every role", () => {
  it.each(ROLES)("lets %s list the lanes of a project in scope", async (role) => {
    const world = await buildWorld();

    const listed = await world.bots[role].call("list_lanes", { project_id: world.projectA });

    expect(listed.isError).toBe(false);
    expect(listed.data).toMatchObject({ lanes: [{ id: world.laneA, project_id: world.projectA, slug: "lane-a" }], truncated: false });
  });

  it.each(ROLES)("lets %s read a lane in scope with its tasks", async (role) => {
    const world = await buildWorld();

    const read = await world.bots[role].call("get_lane", { lane_id: world.laneA });

    expect(read.isError).toBe(false);
    expect(read.data).toMatchObject({
      lane: { id: world.laneA, name: "Lane A", slug: "lane-a", repo: "example", state: "new" },
      tasks: [{ id: world.taskA, lane_id: world.laneA, title: "Task A", status: "in_progress" }],
    });
  });

  it.each(ROLES)("lets %s read a task in scope", async (role) => {
    const world = await buildWorld();

    const read = await world.bots[role].call("get_task", { task_id: world.taskA });

    expect(read.isError).toBe(false);
    expect(read.data).toMatchObject({ id: world.taskA, lane_id: world.laneA, project_id: world.projectA, title: "Task A", flag: null });
  });

  it("lets the front desk and BA read lanes and tasks of every project", async () => {
    const world = await buildWorld();

    for (const role of ["front_desk", "ba"] as const) {
      expect((await world.bots[role].call("list_lanes", { project_id: world.projectB })).data).toMatchObject({ lanes: [{ id: world.laneB }] });
      expect((await world.bots[role].call("get_lane", { lane_id: world.laneB })).isError).toBe(false);
      expect((await world.bots[role].call("get_task", { task_id: world.taskB })).isError).toBe(false);
    }
  });
});

describe("read scope", () => {
  it.each(["coordinator", "engineer"] as const)("answers %s for another project exactly as for an id that does not exist", async (role) => {
    const world = await buildWorld();
    const caller = world.bots[role];

    const foreign = [
      await caller.call("list_lanes", { project_id: world.projectB }),
      await caller.call("get_lane", { lane_id: world.laneB }),
      await caller.call("get_task", { task_id: world.taskB }),
    ];
    const missing = [
      await caller.call("list_lanes", { project_id: "missing" }),
      await caller.call("get_lane", { lane_id: "missing" }),
      await caller.call("get_task", { task_id: "missing" }),
    ];

    expect(foreign).toEqual(missing);
    expect(foreign.map((outcome) => outcome.data)).toEqual([
      { error: { code: "not_found", message: "project not found" } },
      { error: { code: "not_found", message: "lane not found" } },
      { error: { code: "not_found", message: "task not found" } },
    ]);
  });

  it("does not read a foreign task through a lane in scope", async () => {
    const world = await buildWorld();

    const lane = (await world.coordinator.call("get_lane", { lane_id: world.laneA })).data as { tasks: { id: string }[] };

    expect(lane.tasks.map((task) => task.id)).toEqual([world.taskA]);
  });

  it("gives a bound token with no projects nothing to read", async () => {
    const world = await buildWorld();
    const empty = await bot("engineer");

    expect((await empty.call("list_lanes", { project_id: world.projectA })).isError).toBe(true);
    expect((await empty.call("get_lane", { lane_id: world.laneA })).isError).toBe(true);
    expect((await empty.call("get_task", { task_id: world.taskA })).isError).toBe(true);
  });
});

describe("read output", () => {
  it("answers list_lanes with exactly the lane fields", async () => {
    const world = await buildWorld();

    const { data } = await world.coordinator.call("list_lanes", { project_id: world.projectA });

    expect(keysOf(data)).toEqual(["lanes", "truncated"]);
    const [lane] = data.lanes as unknown[];
    expect(keysOf(lane)).toEqual(LANE_KEYS);
  });

  it("answers get_lane with exactly the lane and task fields", async () => {
    const world = await buildWorld();

    const { data } = await world.coordinator.call("get_lane", { lane_id: world.laneA });

    expect(keysOf(data)).toEqual(["lane", "tasks"]);
    expect(keysOf(data.lane)).toEqual(LANE_KEYS);
    const [task] = data.tasks as unknown[];
    expect(keysOf(task)).toEqual(TASK_KEYS);
  });

  it("answers get_task with the task fields, the flag, the description, the events and the checklist", async () => {
    const world = await buildWorld();
    await world.coordinator.call("raise_flag", { target: { kind: "task", id: world.taskA }, reason: "Pick one", chat_url: CHAT });

    const { data } = await world.coordinator.call("get_task", { task_id: world.taskA });

    expect(keysOf(data)).toEqual([...TASK_KEYS, "checklist", "description", "events"].sort());
    expect(data.checklist).toEqual([]);
    expect(keysOf(data.flag)).toEqual(["chat_url", "raised_at", "reason"]);
    expect(data.description).toBeNull();
    expect(data.events).toEqual([{ kind: "created", at: data.created_at, actor_role: "coordinator", note: null }]);
  });

  it("lists every task of a lane, finished ones included, oldest first", async () => {
    const world = await buildWorld();
    const second = await idOf(world.coordinator.call("create_task", { lane_id: world.laneA, title: "Second", chat_url: CHAT }));
    await world.coordinator.call("finish_task", { task_id: world.taskA });

    const { data } = await world.coordinator.call("get_lane", { lane_id: world.laneA });

    expect((data.tasks as { id: string; status: string }[]).map((task) => [task.id, task.status])).toEqual([
      [world.taskA, "done"],
      [second, "in_progress"],
    ]);
  });
});

describe("list_lanes limit", () => {
  it("lists the newest lanes first and says when it left some out", async () => {
    const world = await buildWorld();
    const second = await idOf(world.coordinator.call("create_lane", { backlog_item_id: world.itemA, name: "Second", slug: "second", repo: "example" }));
    // created_at has millisecond precision, so the order is set by hand rather than by timing.
    await env.DB.prepare("UPDATE lanes SET created_at = created_at + 1000 WHERE id = ?1").bind(second).run();

    const all = (await world.coordinator.call("list_lanes", { project_id: world.projectA })).data;
    const one = (await world.coordinator.call("list_lanes", { project_id: world.projectA, limit: 1 })).data;
    const two = (await world.coordinator.call("list_lanes", { project_id: world.projectA, limit: 2 })).data;

    expect((all.lanes as { id: string }[]).map((lane) => lane.id)).toEqual([second, world.laneA]);
    expect(one).toMatchObject({ lanes: [{ id: second }], truncated: true });
    expect((one.lanes as unknown[]).length).toBe(1);
    expect(two).toMatchObject({ truncated: false });
  });

  it.each([0, 201, 1.5])("refuses a limit of %s", async (limit) => {
    const world = await buildWorld();

    expect((await world.coordinator.call("list_lanes", { project_id: world.projectA, limit })).isError).toBe(true);
  });

  it("answers an empty list for a project in scope with no lanes", async () => {
    const world = await buildWorld();
    const frontDesk = world.bots.front_desk;
    const slug = unique("example-empty");
    const empty = await idOf(frontDesk.call("create_project", { name: "Empty", slug }));

    expect((await frontDesk.call("list_lanes", { project_id: empty })).data).toEqual({ lanes: [], truncated: false });
  });
});
