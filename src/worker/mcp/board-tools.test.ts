import { beforeEach, describe, expect, it } from "vitest";
import { connectMcp, issueToken } from "../test/mcp";

type Bot = Awaited<ReturnType<typeof connectMcp>>;

let counter = 0;
function unique(prefix: string) {
  counter += 1;
  return `${prefix}-${counter}`;
}

async function bot(role: "front_desk" | "ba" | "coordinator" | "engineer", projectSlugs: string[] = []) {
  return connectMcp(await issueToken(unique(`example-${role}`), role, projectSlugs));
}

async function idOf(outcome: Promise<{ data: Record<string, unknown> }>) {
  const { id } = (await outcome).data;
  if (typeof id !== "string") throw new Error("the tool did not return an id");
  return id;
}

const CHAT = "https://chat.example.com/room/1";
const PR = "https://git.example.com/example/repo/pull/1";

type World = Awaited<ReturnType<typeof buildWorld>>;

/** Two projects, each with a backlog item, a lane and a task. The coordinator is bound to project A only. */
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
  return { frontDesk, ba: await bot("ba"), coordinatorA, engineer: await bot("engineer", [slugA]), projectA, projectB, itemA, itemB, laneA, laneB, taskA, taskB };
}

async function projectOf(bot: Bot, projectId: string) {
  return (await bot.call("get_project", { project_id: projectId })).data;
}

function taskIn(project: Record<string, unknown>, taskId: string) {
  const tasks = project.tasks as Record<string, unknown>[];
  return tasks.find((task) => task.id === taskId);
}

describe("tools per role", () => {
  it("gives each role exactly its tools", async () => {
    expect(await (await bot("front_desk")).toolNames()).toEqual([
      "clear_flag",
      "create_backlog_item",
      "create_project",
      "get_backlog_item",
      "get_lane",
      "get_project",
      "get_task",
      "list_lanes",
      "list_projects",
      "raise_flag",
      "write_spec",
    ]);
    expect(await (await bot("ba")).toolNames()).toEqual([
      "get_backlog_item",
      "get_lane",
      "get_project",
      "get_task",
      "list_lanes",
      "list_projects",
      "raise_flag",
      "write_spec",
    ]);
    expect(await (await bot("coordinator")).toolNames()).toEqual([
      "cancel_task",
      "close_lane",
      "create_lane",
      "create_task",
      "finish_task",
      "get_backlog_item",
      "get_lane",
      "get_project",
      "get_task",
      "list_lanes",
      "list_projects",
      "open_pr",
      "raise_flag",
      "set_checklist",
      "update_task",
    ]);
    expect(await (await bot("engineer")).toolNames()).toEqual([
      "checkpoint",
      "claim_lane",
      "close_lane",
      "get_backlog_item",
      "get_lane",
      "get_project",
      "get_task",
      "list_lanes",
      "list_projects",
      "pause_for_limit",
      "tick_item",
      "worktree_deleted",
    ]);
  });

  it("treats a tool outside the role as unknown, and changes nothing", async () => {
    const world = await buildWorld();

    const forbidden = [
      [world.coordinatorA, "create_project", { name: "Nope", slug: "nope" }],
      [world.coordinatorA, "create_backlog_item", { project_id: world.projectA, title: "Nope", chat_url: CHAT }],
      [world.coordinatorA, "clear_flag", { target: { kind: "task", id: world.taskA } }],
      [world.ba, "clear_flag", { target: { kind: "task", id: world.taskA } }],
      [world.ba, "create_lane", { backlog_item_id: world.itemA, name: "Nope", slug: "nope", repo: "example" }],
      [world.frontDesk, "create_task", { lane_id: world.laneA, title: "Nope", chat_url: CHAT }],
      [world.frontDesk, "finish_task", { task_id: world.taskA }],
      [world.engineer, "create_lane", { backlog_item_id: world.itemA, name: "Nope", slug: "nope", repo: "example" }],
      [world.engineer, "finish_task", { task_id: world.taskA }],
    ] as const;
    for (const [caller, name, args] of forbidden) {
      await expect(caller.call(name, args)).rejects.toThrow(`Tool ${name} not found`);
    }

    const project = await projectOf(world.frontDesk, world.projectA);
    expect(project.lanes).toHaveLength(1);
    expect(project.tasks).toHaveLength(1);
    expect(taskIn(project, world.taskA)).toMatchObject({ status: "in_progress" });
    expect((await world.frontDesk.call("list_projects")).data.projects).toHaveLength(2);
  });
});

describe("front desk and BA writes", () => {
  it("creates a project, rejecting a slug that is taken", async () => {
    const frontDesk = await bot("front_desk");
    const slug = unique("example-taken");
    expect(await frontDesk.call("create_project", { name: "First", slug })).toMatchObject({ isError: false });

    const again = await frontDesk.call("create_project", { name: "Second", slug });

    expect(again.isError).toBe(true);
    expect(again.data).toEqual({ error: { code: "conflict", message: "A project with this slug already exists" } });
  });

  it("creates a project with its GitHub repo in lowercase, rejecting a repo another project has", async () => {
    const frontDesk = await bot("front_desk");
    const repo = unique("Example-Owner/Example-Repo");
    const id = await idOf(frontDesk.call("create_project", { name: "Linked", slug: unique("example-linked"), repo }));

    const { projects } = (await frontDesk.call("list_projects")).data as { projects: { id: string; repo: string | null }[] };
    expect(projects.find((project) => project.id === id)?.repo).toBe(repo.toLowerCase());

    const again = await frontDesk.call("create_project", { name: "Second", slug: unique("example-second"), repo: repo.toUpperCase() });
    expect(again.data).toEqual({ error: { code: "conflict", message: "repo_taken" } });
    const after = (await frontDesk.call("list_projects")).data as { projects: unknown[] };
    expect(after.projects).toHaveLength(projects.length);
  });

  it("creates a project with no repo when none is sent", async () => {
    const frontDesk = await bot("front_desk");
    const id = await idOf(frontDesk.call("create_project", { name: "Unlinked", slug: unique("example-unlinked") }));

    const { projects } = (await frontDesk.call("list_projects")).data as { projects: { id: string; repo: string | null }[] };
    expect(projects.find((project) => project.id === id)?.repo).toBeNull();
  });

  it("creates a backlog item in the queue, and answers not_found for an unknown project", async () => {
    const world = await buildWorld();
    const id = await idOf(world.frontDesk.call("create_backlog_item", { project_id: world.projectA, title: "  Padded title ", chat_url: CHAT }));

    const item = (await world.frontDesk.call("get_backlog_item", { backlog_item_id: id })).data;
    expect(item).toMatchObject({ title: "Padded title", column: "queue", chat_url: CHAT, spec: null, flag: null });

    const missing = await world.frontDesk.call("create_backlog_item", { project_id: "missing", title: "x", chat_url: CHAT });
    expect(missing.data).toEqual({ error: { code: "not_found", message: "project not found" } });
  });

  it("lets the front desk and BA write a spec, moving queue to spec and keeping moved_at on later writes", async () => {
    const world = await buildWorld();
    for (const writer of [world.ba, world.frontDesk]) {
      const id = await idOf(world.frontDesk.call("create_backlog_item", { project_id: world.projectA, title: "Needs spec", chat_url: CHAT }));

      expect((await writer.call("write_spec", { backlog_item_id: id, spec: "First version" })).data).toEqual({ column: "spec" });
      const first = (await writer.call("get_backlog_item", { backlog_item_id: id })).data;
      expect(first).toMatchObject({ column: "spec", spec: "First version" });

      await writer.call("write_spec", { backlog_item_id: id, spec: "Second version" });
      const second = (await writer.call("get_backlog_item", { backlog_item_id: id })).data;
      expect(second).toMatchObject({ spec: "Second version", moved_at: first.moved_at });
    }
  });

  it("keeps spec text out of get_project", async () => {
    const world = await buildWorld();
    await world.ba.call("write_spec", { backlog_item_id: world.itemA, spec: "Secret plan" });

    const project = await projectOf(world.ba, world.projectA);

    expect(JSON.stringify(project)).not.toContain("Secret plan");
    expect(project.backlog_items).toMatchObject([{ id: world.itemA, column: "spec", has_spec: true }]);
  });

  it("answers not_found when a spec is written for an unknown item", async () => {
    const ba = await bot("ba");
    expect((await ba.call("write_spec", { backlog_item_id: "missing", spec: "x" })).data).toEqual({
      error: { code: "not_found", message: "backlog item not found" },
    });
  });
});

describe("coordinator writes", () => {
  it("creates lanes and tasks in its project, copying the project id", async () => {
    const world = await buildWorld();

    const project = await projectOf(world.coordinatorA, world.projectA);

    expect(project.lanes).toMatchObject([{ id: world.laneA, backlog_item_id: world.itemA, project_id: world.projectA, name: "Lane A" }]);
    expect(project.tasks).toMatchObject([
      { id: world.taskA, lane_id: world.laneA, project_id: world.projectA, status: "in_progress", pr_url: null, finished_at: null, chat_url: CHAT },
    ]);
  });

  it("moves a task to pr_open, treating the same URL as a no-op and a new URL as an update that keeps moved_at", async () => {
    const world = await buildWorld();

    expect((await world.coordinatorA.call("open_pr", { task_id: world.taskA, pr_url: PR })).data).toEqual({ outcome: "moved" });
    const opened = taskIn(await projectOf(world.coordinatorA, world.projectA), world.taskA);
    expect(opened).toMatchObject({ status: "pr_open", pr_url: PR });

    expect((await world.coordinatorA.call("open_pr", { task_id: world.taskA, pr_url: PR })).data).toEqual({ outcome: "unchanged" });
    const other = "https://git.example.com/example/repo/pull/2";
    expect((await world.coordinatorA.call("open_pr", { task_id: world.taskA, pr_url: other })).data).toEqual({ outcome: "pr_url_updated" });
    expect(taskIn(await projectOf(world.coordinatorA, world.projectA), world.taskA)).toMatchObject({
      status: "pr_open",
      pr_url: other,
      moved_at: opened?.moved_at,
    });
  });

  it("finishes a task from in progress or pr_open, and a repeat changes nothing", async () => {
    const world = await buildWorld();
    await world.coordinatorA.call("open_pr", { task_id: world.taskA, pr_url: PR });

    expect((await world.coordinatorA.call("finish_task", { task_id: world.taskA })).data).toEqual({ outcome: "moved" });
    const finished = await world.frontDesk.call("get_project", { project_id: world.projectA });
    expect(finished.data.tasks).toEqual([]);

    expect((await world.coordinatorA.call("finish_task", { task_id: world.taskA })).data).toEqual({ outcome: "unchanged" });
  });

  it("cancels a task straight from in progress, and a repeat changes nothing", async () => {
    const world = await buildWorld();

    expect((await world.coordinatorA.call("cancel_task", { task_id: world.taskA })).data).toEqual({ outcome: "moved" });
    expect((await world.coordinatorA.call("cancel_task", { task_id: world.taskA })).data).toEqual({ outcome: "unchanged" });
  });

  it("refuses to switch between done and cancelled, and to open a PR on a finished task", async () => {
    const world = await buildWorld();
    await world.coordinatorA.call("finish_task", { task_id: world.taskA });

    expect((await world.coordinatorA.call("cancel_task", { task_id: world.taskA })).data).toEqual({
      error: { code: "conflict", message: "Task is already done" },
    });
    expect((await world.coordinatorA.call("open_pr", { task_id: world.taskA, pr_url: PR })).data).toEqual({
      error: { code: "conflict", message: "Task is already done" },
    });

    const second = await idOf(world.coordinatorA.call("create_task", { lane_id: world.laneA, title: "Second", chat_url: CHAT }));
    await world.coordinatorA.call("cancel_task", { task_id: second });
    expect((await world.coordinatorA.call("finish_task", { task_id: second })).data).toEqual({
      error: { code: "conflict", message: "Task is already cancelled" },
    });
  });

  it("can create a lane for a backlog item that is still in the queue", async () => {
    const world = await buildWorld();
    const queued = await idOf(world.frontDesk.call("create_backlog_item", { project_id: world.projectA, title: "Queued", chat_url: CHAT }));

    expect(
      (await world.coordinatorA.call("create_lane", { backlog_item_id: queued, name: "Early lane", slug: "early-lane", repo: "example" })).isError,
    ).toBe(false);
  });
});

describe("project scope", () => {
  let world: World;
  beforeEach(async () => {
    world = await buildWorld();
  });

  it("answers not_found for a foreign project, backlog item, lane and task, and changes nothing", async () => {
    const { coordinatorA: coordinator } = world;
    const before = await projectOf(world.frontDesk, world.projectB);

    const attempts = [
      coordinator.call("get_project", { project_id: world.projectB }),
      coordinator.call("get_backlog_item", { backlog_item_id: world.itemB }),
      coordinator.call("create_lane", { backlog_item_id: world.itemB, name: "Intruder", slug: "intruder", repo: "example" }),
      coordinator.call("create_task", { lane_id: world.laneB, title: "Intruder", chat_url: CHAT }),
      coordinator.call("open_pr", { task_id: world.taskB, pr_url: PR }),
      coordinator.call("finish_task", { task_id: world.taskB }),
      coordinator.call("cancel_task", { task_id: world.taskB }),
      coordinator.call("raise_flag", { target: { kind: "task", id: world.taskB }, reason: "Intruder", chat_url: CHAT }),
      coordinator.call("raise_flag", { target: { kind: "backlog_item", id: world.itemB }, reason: "Intruder", chat_url: CHAT }),
    ];
    for (const attempt of await Promise.all(attempts)) {
      expect(attempt.isError).toBe(true);
      expect((attempt.data.error as { code: string }).code).toBe("not_found");
    }

    expect(await projectOf(world.frontDesk, world.projectB)).toEqual(before);
  });

  it("answers a foreign id exactly as it answers an id that does not exist", async () => {
    const foreign = await world.coordinatorA.call("finish_task", { task_id: world.taskB });
    const missing = await world.coordinatorA.call("finish_task", { task_id: "missing" });

    expect(foreign).toEqual(missing);
  });

  it("lists only the bound projects", async () => {
    const { projects } = (await world.coordinatorA.call("list_projects")).data as { projects: { id: string }[] };

    expect(projects.map((project) => project.id)).toEqual([world.projectA]);
  });

  it("gives a coordinator with no projects no view and no writes", async () => {
    const empty = await bot("coordinator");

    expect((await empty.call("list_projects")).data).toEqual({ projects: [] });
    expect((await empty.call("get_project", { project_id: world.projectA })).isError).toBe(true);
    expect((await empty.call("create_lane", { backlog_item_id: world.itemA, name: "x", slug: "x", repo: "example" })).isError).toBe(true);
    expect((await empty.call("finish_task", { task_id: world.taskA })).isError).toBe(true);
    expect(taskIn(await projectOf(world.frontDesk, world.projectA), world.taskA)).toMatchObject({ status: "in_progress" });
  });

  it("lets the front desk and BA see every project", async () => {
    for (const writer of [world.frontDesk, world.ba]) {
      expect((await writer.call("get_project", { project_id: world.projectB })).isError).toBe(false);
      expect((await writer.call("get_backlog_item", { backlog_item_id: world.itemB })).isError).toBe(false);
    }
  });
});

describe("flags", () => {
  const target = (kind: "backlog_item" | "task", id: string) => ({ target: { kind, id } });

  it("raises once, reports already_raised afterwards, and keeps the first reason", async () => {
    const world = await buildWorld();
    const flag = (reason: string) => ({ ...target("task", world.taskA), reason, chat_url: CHAT });

    expect((await world.coordinatorA.call("raise_flag", flag("First reason"))).data).toEqual({ outcome: "raised" });
    expect((await world.ba.call("raise_flag", flag("Second reason"))).data).toEqual({ outcome: "already_raised" });

    const raised = taskIn(await projectOf(world.frontDesk, world.projectA), world.taskA);
    expect(raised).toMatchObject({ flag: { reason: "First reason", chat_url: CHAT } });
  });

  it("lets every role raise on a backlog item, even one that has lanes", async () => {
    const world = await buildWorld();
    for (const writer of [world.frontDesk, world.ba, world.coordinatorA]) {
      expect((await writer.call("raise_flag", { ...target("backlog_item", world.itemA), reason: "Look", chat_url: CHAT })).isError).toBe(false);
    }

    const project = await projectOf(world.frontDesk, world.projectA);
    expect(project.backlog_items).toMatchObject([{ id: world.itemA, flag: { reason: "Look" } }]);
  });

  it("can flag a finished task, and finishing does not clear a flag", async () => {
    const world = await buildWorld();
    await world.coordinatorA.call("raise_flag", { ...target("task", world.taskA), reason: "Check", chat_url: CHAT });
    await world.coordinatorA.call("finish_task", { task_id: world.taskA });

    const project = await projectOf(world.frontDesk, world.projectA);
    expect(taskIn(project, world.taskA)).toMatchObject({ status: "done", flag: { reason: "Check" } });

    const second = await idOf(world.coordinatorA.call("create_task", { lane_id: world.laneA, title: "Second", chat_url: CHAT }));
    await world.coordinatorA.call("finish_task", { task_id: second });
    expect((await world.coordinatorA.call("raise_flag", { ...target("task", second), reason: "Late", chat_url: CHAT })).data).toEqual({
      outcome: "raised",
    });
  });

  it("is cleared only by the front desk, and clearing an unflagged card changes nothing", async () => {
    const world = await buildWorld();
    await world.coordinatorA.call("raise_flag", { ...target("task", world.taskA), reason: "Look", chat_url: CHAT });

    await expect(world.ba.call("clear_flag", target("task", world.taskA))).rejects.toThrow("Tool clear_flag not found");
    await expect(world.coordinatorA.call("clear_flag", target("task", world.taskA))).rejects.toThrow("Tool clear_flag not found");
    expect(taskIn(await projectOf(world.frontDesk, world.projectA), world.taskA)).toMatchObject({ flag: { reason: "Look" } });

    expect((await world.frontDesk.call("clear_flag", target("task", world.taskA))).data).toEqual({ outcome: "cleared" });
    expect(taskIn(await projectOf(world.frontDesk, world.projectA), world.taskA)).toMatchObject({ flag: null });
    expect((await world.frontDesk.call("clear_flag", target("task", world.taskA))).data).toEqual({ outcome: "unchanged" });
  });

  it("answers not_found for an unknown card", async () => {
    const frontDesk = await bot("front_desk");

    expect((await frontDesk.call("clear_flag", target("task", "missing"))).data).toEqual({ error: { code: "not_found", message: "task not found" } });
    expect((await frontDesk.call("raise_flag", { ...target("backlog_item", "missing"), reason: "x", chat_url: CHAT })).isError).toBe(true);
  });
});

describe("input limits", () => {
  const long = (length: number) => "x".repeat(length);

  it.each([
    ["a name over 100 characters", "create_project", { name: long(101), slug: "example-slug" }],
    ["a blank name", "create_project", { name: "   ", slug: "example-slug" }],
    ["a slug with capitals", "create_project", { name: "x", slug: "Example" }],
    ["a slug with a double dash", "create_project", { name: "x", slug: "ex--ample" }],
    ["a slug over 64 characters", "create_project", { name: "x", slug: long(65) }],
    ["an unknown argument", "create_project", { name: "x", slug: "example-slug", admin: true }],
    ["a repo with no owner", "create_project", { name: "x", slug: "example-slug", repo: "example-repo" }],
    ["a repo with two slashes", "create_project", { name: "x", slug: "example-slug", repo: "example-owner/example/repo" }],
    ["a repo owner that starts with a dash", "create_project", { name: "x", slug: "example-slug", repo: "-owner/example-repo" }],
    ["a repo named ..", "create_project", { name: "x", slug: "example-slug", repo: "example-owner/.." }],
    ["a repo given as a URL", "create_project", { name: "x", slug: "example-slug", repo: "https://github.com/example-owner/example-repo" }],
  ])("refuses %s and creates no project", async (_label, tool, args) => {
    const frontDesk = await bot("front_desk");
    const before = (await frontDesk.call("list_projects")).data;

    expect((await frontDesk.call(tool, args)).isError).toBe(true);

    expect((await frontDesk.call("list_projects")).data).toEqual(before);
  });

  it.each([
    ["a title over 200 characters", { title: long(201), chat_url: CHAT }],
    ["a blank title", { title: " ", chat_url: CHAT }],
    ["a plain http link", { title: "x", chat_url: "http://chat.example.com/1" }],
    ["a link that is not a URL", { title: "x", chat_url: "chat" }],
    ["a link over 2048 characters", { title: "x", chat_url: `https://chat.example.com/${long(2048)}` }],
  ])("refuses %s on a backlog item", async (_label, args) => {
    const world = await buildWorld();

    expect((await world.frontDesk.call("create_backlog_item", { project_id: world.projectA, ...args })).isError).toBe(true);

    expect((await projectOf(world.frontDesk, world.projectA)).backlog_items).toHaveLength(1);
  });

  it("refuses a spec over 20000 characters and a flag reason over 500, leaving the card unchanged", async () => {
    const world = await buildWorld();

    expect((await world.ba.call("write_spec", { backlog_item_id: world.itemA, spec: long(20001) })).isError).toBe(true);
    expect((await world.ba.call("get_backlog_item", { backlog_item_id: world.itemA })).data).toMatchObject({ column: "queue", spec: null });

    const args = { target: { kind: "task", id: world.taskA }, chat_url: CHAT };
    expect((await world.ba.call("raise_flag", { ...args, reason: long(501) })).isError).toBe(true);
    expect((await world.ba.call("raise_flag", { ...args, reason: " " })).isError).toBe(true);
    expect(taskIn(await projectOf(world.frontDesk, world.projectA), world.taskA)).toMatchObject({ flag: null });
  });

  it("refuses an id over 64 characters and a PR link that is not https", async () => {
    const world = await buildWorld();

    expect((await world.coordinatorA.call("finish_task", { task_id: long(65) })).isError).toBe(true);
    expect((await world.coordinatorA.call("open_pr", { task_id: world.taskA, pr_url: "ftp://git.example.com/1" })).isError).toBe(true);
    expect(taskIn(await projectOf(world.frontDesk, world.projectA), world.taskA)).toMatchObject({ status: "in_progress", pr_url: null });
  });
});

describe("chat and PR links", () => {
  const THREAD_UUID = "11111111-2222-4333-8444-555555555555";
  const BOT_UUID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  const THREAD = `openmausbot://thread/${THREAD_UUID}?bot=${BOT_UUID}`;

  it("saves a thread chat link on a backlog item, a task and a flag, trimmed and otherwise unchanged", async () => {
    const world = await buildWorld();
    const padded = `  ${THREAD}  `;

    const item = await idOf(world.frontDesk.call("create_backlog_item", { project_id: world.projectA, title: "Thread item", chat_url: padded }));
    expect((await world.frontDesk.call("get_backlog_item", { backlog_item_id: item })).data).toMatchObject({ chat_url: THREAD });

    const task = await idOf(world.coordinatorA.call("create_task", { lane_id: world.laneA, title: "Thread task", chat_url: padded }));
    expect(taskIn(await projectOf(world.frontDesk, world.projectA), task)).toMatchObject({ chat_url: THREAD });

    expect(
      (await world.ba.call("raise_flag", { target: { kind: "task", id: task }, reason: "Look", chat_url: padded })).data,
    ).toEqual({ outcome: "raised" });
    expect(taskIn(await projectOf(world.frontDesk, world.projectA), task)).toMatchObject({ flag: { chat_url: THREAD } });
  });

  const BAD_LINKS: readonly (readonly [string, string])[] = [
    ["a plain http link", "http://chat.example.com/1"],
    ["a javascript link", "javascript:alert(1)"],
    ["a link that is not a URL", "chat"],
    ["a link over 2048 characters", `https://chat.example.com/${"x".repeat(2048)}`],
    ["an https link with a user name", "https://user@chat.example.com/1"],
    ["an https link with a password", "https://:secret@chat.example.com/1"],
    ["the pair scheme", "openmausbot://pair"],
    ["a thread link with no bot", `openmausbot://thread/${THREAD_UUID}`],
    ["a thread link with an empty bot", `openmausbot://thread/${THREAD_UUID}?bot=`],
    ["a thread link whose thread id is not a UUID", `openmausbot://thread/not-a-uuid?bot=${BOT_UUID}`],
    ["a thread link whose bot id is not a UUID", `openmausbot://thread/${THREAD_UUID}?bot=not-a-uuid`],
    ["a thread link with a port", `openmausbot://thread:443/${THREAD_UUID}?bot=${BOT_UUID}`],
    ["a thread link with a hash", `${THREAD}#x`],
    ["a thread link with a user name", `openmausbot://user@thread/${THREAD_UUID}?bot=${BOT_UUID}`],
    ["a thread link with a password", `openmausbot://:secret@thread/${THREAD_UUID}?bot=${BOT_UUID}`],
    ["a thread link with an extra query parameter", `${THREAD}&extra=1`],
    ["a thread link with a trailing slash", `openmausbot://thread/${THREAD_UUID}/?bot=${BOT_UUID}`],
    ["a thread link whose host is uppercase", `openmausbot://THREAD/${THREAD_UUID}?bot=${BOT_UUID}`],
  ];

  it.each(BAD_LINKS)("refuses %s everywhere a link is written, changing nothing", async (_label, link) => {
    const world = await buildWorld();
    const before = await projectOf(world.frontDesk, world.projectA);

    const attempts = [
      world.frontDesk.call("create_backlog_item", { project_id: world.projectA, title: "Bad", chat_url: link }),
      world.coordinatorA.call("create_task", { lane_id: world.laneA, title: "Bad", chat_url: link }),
      world.ba.call("raise_flag", { target: { kind: "task", id: world.taskA }, reason: "Bad", chat_url: link }),
      world.coordinatorA.call("open_pr", { task_id: world.taskA, pr_url: link }),
    ];
    for (const attempt of await Promise.all(attempts)) {
      expect(attempt.isError).toBe(true);
    }

    expect(await projectOf(world.frontDesk, world.projectA)).toEqual(before);
  });

  it("refuses the valid thread link as a PR link", async () => {
    const world = await buildWorld();

    expect((await world.coordinatorA.call("open_pr", { task_id: world.taskA, pr_url: THREAD })).isError).toBe(true);

    expect(taskIn(await projectOf(world.frontDesk, world.projectA), world.taskA)).toMatchObject({ status: "in_progress", pr_url: null });
  });
});
