import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { connectMcp, issueToken } from "../test/mcp";

type Bot = Awaited<ReturnType<typeof bot>>;

let counter = 0;
function unique(prefix: string) {
  counter += 1;
  return `${prefix}-${counter}`;
}

async function bot(role: "front_desk" | "ba" | "coordinator" | "engineer", projectSlugs: string[] = []) {
  const name = unique(`example-${role}`);
  return { ...(await connectMcp(await issueToken(name, role, projectSlugs))), name };
}

async function idOf(outcome: Promise<{ data: Record<string, unknown> }>) {
  const { id } = (await outcome).data;
  if (typeof id !== "string") throw new Error("the tool did not return an id");
  return id;
}

const CHAT = "https://chat.example.com/room/1";
const PR = "https://git.example.com/example/repo/pull/1";
const MODEL = "example-model";
const EFFORT = "high";
const SHA = "abc1234";
const FUTURE = "2035-06-01T00:00:00.000Z";
const EARLIER = "2035-01-01T00:00:00.000Z";
const PAST = "2020-01-01T00:00:00.000Z";

/** Two projects, each with a backlog item and a lane. The engineer is bound to project A only. */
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
  return {
    frontDesk,
    ba: await bot("ba"),
    coordinatorA,
    coordinatorB,
    engineer: await bot("engineer", [slugA]),
    slugA,
    projectA,
    projectB,
    itemA,
    itemB,
    laneA,
    laneB,
  };
}

async function projectOf(bot: Bot, projectId: string) {
  return (await bot.call("get_project", { project_id: projectId })).data;
}

function laneIn(project: Record<string, unknown>, laneId: string) {
  return (project.lanes as Record<string, unknown>[]).find((lane) => lane.id === laneId);
}

function runnerRow() {
  return env.DB.prepare("SELECT lane_id, holder, lease_expires_at, blocked_until FROM runner WHERE id = 1").first<{
    lane_id: string | null;
    holder: string | null;
    lease_expires_at: number | null;
    blocked_until: number | null;
  }>();
}

function claimArgs(laneId: string) {
  return { lane_id: laneId, model: MODEL, effort: EFFORT };
}

function wipArgs(laneId: string, notes = "Saved work") {
  return { lane_id: laneId, commit_sha: SHA, notes, dirty_files: 1, unpushed_commits: 2 };
}

// Each test starts with an empty lock, so one test cannot leave the machine busy for the next.
beforeEach(async () => {
  await env.DB.prepare("DELETE FROM runner").run();
});

describe("lane creation", () => {
  it("creates a lane with a slug and repo, defaulting the branch and computing the worktree path", async () => {
    const world = await buildWorld();
    const lane = laneIn(await projectOf(world.frontDesk, world.projectA), world.laneA);

    expect(lane).toMatchObject({
      id: world.laneA,
      slug: "lane-a",
      repo: "example",
      branch: "lane-a",
      worktree_path: "~/wt/example/lane-a",
      state: "new",
      state_at: expect.any(Number),
    });

    const slashed = await idOf(
      world.coordinatorA.call("create_lane", {
        backlog_item_id: world.itemA,
        name: "Slashed lane",
        slug: "second-lane",
        repo: "example",
        branch: "feature/second-lane",
      }),
    );
    expect(laneIn(await projectOf(world.frontDesk, world.projectA), slashed)).toMatchObject({
      branch: "feature/second-lane",
      worktree_path: "~/wt/example/second-lane",
      state: "new",
    });
  });

  it("refuses a taken slug in the same project and names the lane that owns it, while allowing it in another project", async () => {
    const world = await buildWorld();

    const taken = await world.coordinatorA.call("create_lane", {
      backlog_item_id: world.itemA,
      name: "Duplicate",
      slug: "lane-a",
      repo: "example",
    });

    expect(taken.data).toEqual({ error: { code: "conflict", message: "slug_taken", lane_id: world.laneA } });
    expect((await projectOf(world.frontDesk, world.projectA)).lanes).toHaveLength(1);

    const elsewhere = await world.coordinatorB.call("create_lane", {
      backlog_item_id: world.itemB,
      name: "Same slug",
      slug: "lane-a",
      repo: "example",
    });
    expect(elsewhere.isError).toBe(false);
    expect((await projectOf(world.frontDesk, world.projectB)).lanes).toHaveLength(2);
  });

  it("refuses a slug, repo, or branch that is not one safe path, and creates no lane", async () => {
    const world = await buildWorld();
    const badLanes: readonly (readonly [string, Record<string, unknown>])[] = [
      ["a slug with a slash", { name: "x", slug: "lane/x", repo: "example" }],
      ["a slug with a parent segment", { name: "x", slug: "..", repo: "example" }],
      ["a slug with capitals", { name: "x", slug: "Lane-X", repo: "example" }],
      ["a repo with a slash", { name: "x", slug: "lane-x", repo: "dir/example" }],
      ["a branch with a parent segment", { name: "x", slug: "lane-x", repo: "example", branch: "feature/../x" }],
      ["a branch with a space", { name: "x", slug: "lane-x", repo: "example", branch: "feature x" }],
      ["a branch with a leading slash", { name: "x", slug: "lane-x", repo: "example", branch: "/feature" }],
      ["a branch with a trailing slash", { name: "x", slug: "lane-x", repo: "example", branch: "feature/" }],
      ["a missing slug", { name: "x", repo: "example" }],
      ["a missing repo", { name: "x", slug: "lane-x" }],
    ];

    for (const [label, lane] of badLanes) {
      const outcome = await world.coordinatorA.call("create_lane", { backlog_item_id: world.itemA, ...lane });
      expect(outcome.isError, label).toBe(true);
    }

    expect((await projectOf(world.frontDesk, world.projectA)).lanes).toHaveLength(1);
  });
});

describe("claiming a lane", () => {
  it("answers a first claim with the new lane facts, and a later claim with the saved checkpoint", async () => {
    const world = await buildWorld();

    const first = await world.engineer.call("claim_lane", claimArgs(world.laneA));
    expect(first.data).toEqual({
      worktree_path: "~/wt/example/lane-a",
      branch: "lane-a",
      notes: null,
      last_wip_sha: null,
      previous_state: "new",
      worktree_expected: false,
    });

    expect((await world.engineer.call("checkpoint", wipArgs(world.laneA, "First note"))).data).toEqual({ state: "running" });

    const later = await world.engineer.call("claim_lane", claimArgs(world.laneA));
    expect(later.data).toEqual({
      worktree_path: "~/wt/example/lane-a",
      branch: "lane-a",
      notes: "First note",
      last_wip_sha: SHA,
      previous_state: "running",
      worktree_expected: true,
    });
    expect(laneIn(await projectOf(world.frontDesk, world.projectA), world.laneA)).toMatchObject({ state: "running", attempts: 2 });
  });

  it("refuses another lane while the lease holds, names the holder, and allows the other lane once it expires", async () => {
    const world = await buildWorld();
    const second = await idOf(
      world.coordinatorA.call("create_lane", { backlog_item_id: world.itemA, name: "Lane A2", slug: "lane-a-2", repo: "example" }),
    );

    expect((await world.engineer.call("claim_lane", claimArgs(world.laneA))).isError).toBe(false);

    const busy = await world.engineer.call("claim_lane", claimArgs(second));
    expect(busy.data).toEqual({
      error: {
        code: "conflict",
        message: "runner_busy",
        lane_id: world.laneA,
        worktree_path: "~/wt/example/lane-a",
        holder: world.engineer.name,
      },
    });
    expect(laneIn(await projectOf(world.frontDesk, world.projectA), second)).toMatchObject({ state: "new", attempts: null });

    expect((await world.engineer.call("claim_lane", claimArgs(world.laneA))).isError).toBe(false);
    expect(laneIn(await projectOf(world.frontDesk, world.projectA), world.laneA)).toMatchObject({ attempts: 2 });

    await env.DB.prepare("UPDATE runner SET lease_expires_at = 0 WHERE id = 1").run();
    expect((await world.engineer.call("claim_lane", claimArgs(second))).data).toMatchObject({
      worktree_path: "~/wt/example/lane-a-2",
      previous_state: "new",
    });
    expect((await runnerRow())?.lane_id).toBe(second);
  });
});

describe("checkpointing", () => {
  it("renews the lease, and ending the run releases the lock for another lane", async () => {
    const world = await buildWorld();
    const second = await idOf(
      world.coordinatorA.call("create_lane", { backlog_item_id: world.itemA, name: "Lane A2", slug: "lane-a-2", repo: "example" }),
    );
    await world.engineer.call("claim_lane", claimArgs(world.laneA));
    await env.DB.prepare("UPDATE runner SET lease_expires_at = 1 WHERE id = 1").run();

    expect((await world.engineer.call("checkpoint", wipArgs(world.laneA))).data).toEqual({ state: "running" });
    const renewed = await runnerRow();
    expect(renewed?.lane_id).toBe(world.laneA);
    expect(renewed?.lease_expires_at).toBeGreaterThan(1);

    expect((await world.engineer.call("checkpoint", { ...wipArgs(world.laneA), end_run: true })).data).toEqual({ state: "idle" });
    expect((await runnerRow())?.lane_id).toBeNull();
    expect(laneIn(await projectOf(world.frontDesk, world.projectA), world.laneA)).toMatchObject({ state: "idle" });

    expect((await world.engineer.call("claim_lane", claimArgs(second))).isError).toBe(false);
  });
});

describe("usage limits", () => {
  it("pauses a lane and blocks every claim until the resume time, without ever shortening the block", async () => {
    const world = await buildWorld();
    const second = await idOf(
      world.coordinatorA.call("create_lane", { backlog_item_id: world.itemA, name: "Lane A2", slug: "lane-a-2", repo: "example" }),
    );

    const paused = await world.engineer.call("pause_for_limit", { ...wipArgs(world.laneA, "Hit the usage limit"), resume_after: FUTURE });
    expect(paused.data).toEqual({ state: "paused_usage_limit", blocked_until: FUTURE });
    expect(laneIn(await projectOf(world.frontDesk, world.projectA), world.laneA)).toMatchObject({
      state: "paused_usage_limit",
      notes: "Hit the usage limit",
      last_wip_sha: SHA,
      dirty_files: 1,
      unpushed_commits: 2,
    });

    const past = await world.engineer.call("pause_for_limit", { ...wipArgs(world.laneA, "Late"), resume_after: PAST });
    expect(past.data).toEqual({ error: { code: "invalid_input", message: "resume_after must be in the future" } });
    expect((await runnerRow())?.blocked_until).toBe(Date.parse(FUTURE));
    expect(laneIn(await projectOf(world.frontDesk, world.projectA), world.laneA)).toMatchObject({ notes: "Hit the usage limit", last_wip_sha: SHA });

    for (const laneId of [world.laneA, second]) {
      expect((await world.engineer.call("claim_lane", claimArgs(laneId))).data).toEqual({
        error: { code: "conflict", message: "paused_usage_limit", resume_after: FUTURE },
      });
    }

    expect((await world.engineer.call("pause_for_limit", { ...wipArgs(world.laneA, "Shorter"), resume_after: EARLIER })).data).toEqual({
      state: "paused_usage_limit",
      blocked_until: FUTURE,
    });
    expect((await world.engineer.call("claim_lane", claimArgs(second))).data).toEqual({
      error: { code: "conflict", message: "paused_usage_limit", resume_after: FUTURE },
    });

    await env.DB.prepare("UPDATE runner SET blocked_until = 0 WHERE id = 1").run();
    expect((await world.engineer.call("claim_lane", claimArgs(second))).isError).toBe(false);

    await env.DB.prepare("UPDATE runner SET blocked_until = NULL WHERE id = 1").run();
    expect((await world.engineer.call("pause_for_limit", wipArgs(second))).data).toEqual({ state: "paused_usage_limit", blocked_until: null });
    expect((await runnerRow())?.lane_id).toBeNull();

    expect((await world.engineer.call("claim_lane", claimArgs(world.laneA))).data).toMatchObject({ previous_state: "paused_usage_limit" });
  });
});

describe("closing a lane", () => {
  it("closes as merged with the pull request and counts, and refuses a later claim or a different ending", async () => {
    const world = await buildWorld();
    await world.engineer.call("claim_lane", claimArgs(world.laneA));

    expect(
      (await world.engineer.call("close_lane", { lane_id: world.laneA, outcome: "merged", pr_url: PR, dirty_files: 2, unpushed_commits: 1 })).data,
    ).toEqual({ outcome: "closed", state: "merged" });
    expect(laneIn(await projectOf(world.frontDesk, world.projectA), world.laneA)).toMatchObject({
      state: "merged",
      pr_url: PR,
      dirty_files: 2,
      unpushed_commits: 1,
    });
    expect((await runnerRow())?.lane_id).toBeNull();

    expect((await world.engineer.call("claim_lane", claimArgs(world.laneA))).data).toEqual({
      error: { code: "conflict", message: "lane_closed" },
    });
    expect(
      (await world.engineer.call("close_lane", { lane_id: world.laneA, outcome: "merged", pr_url: PR, dirty_files: 2, unpushed_commits: 1 })).data,
    ).toEqual({ outcome: "unchanged", state: "merged" });
    expect(
      (await world.engineer.call("close_lane", { lane_id: world.laneA, outcome: "dropped", dirty_files: 0, unpushed_commits: 0 })).data,
    ).toEqual({ error: { code: "conflict", message: "lane_closed" } });

    const second = await idOf(
      world.coordinatorA.call("create_lane", { backlog_item_id: world.itemA, name: "Lane A2", slug: "lane-a-2", repo: "example" }),
    );
    expect((await world.coordinatorA.call("close_lane", { lane_id: second, outcome: "dropped", dirty_files: 0, unpushed_commits: 0 })).data).toEqual({
      outcome: "closed",
      state: "dropped",
    });
  });
});

describe("recording a deleted worktree", () => {
  it("refuses before the lane closes and when a count is missing or above zero, and keeps the notes afterwards", async () => {
    const world = await buildWorld();
    const dirty = await idOf(
      world.coordinatorA.call("create_lane", { backlog_item_id: world.itemA, name: "Dirty lane", slug: "lane-a-2", repo: "example" }),
    );
    const uncounted = await idOf(
      world.coordinatorA.call("create_lane", { backlog_item_id: world.itemA, name: "Uncounted lane", slug: "lane-a-3", repo: "example" }),
    );

    await world.engineer.call("claim_lane", claimArgs(world.laneA));
    expect((await world.engineer.call("worktree_deleted", { lane_id: world.laneA })).data).toEqual({
      error: { code: "conflict", message: "lane_not_closed", state: "running" },
    });
    await world.engineer.call("checkpoint", { ...wipArgs(world.laneA, "Saved note"), end_run: true });
    expect((await world.engineer.call("worktree_deleted", { lane_id: world.laneA })).data).toEqual({
      error: { code: "conflict", message: "lane_not_closed", state: "idle" },
    });

    await world.engineer.call("close_lane", { lane_id: world.laneA, outcome: "merged", dirty_files: 0, unpushed_commits: 0 });
    expect((await world.engineer.call("worktree_deleted", { lane_id: world.laneA })).data).toEqual({ outcome: "deleted" });
    expect((await world.engineer.call("worktree_deleted", { lane_id: world.laneA })).data).toEqual({ outcome: "unchanged" });
    expect(laneIn(await projectOf(world.frontDesk, world.projectA), world.laneA)).toMatchObject({
      notes: "Saved note",
      worktree_deleted_at: expect.any(Number),
    });

    await world.engineer.call("close_lane", { lane_id: dirty, outcome: "merged", dirty_files: 2, unpushed_commits: 3 });
    expect((await world.engineer.call("worktree_deleted", { lane_id: dirty })).data).toEqual({
      error: { code: "conflict", message: "unpushed_or_dirty" },
    });

    await env.DB.prepare("UPDATE lanes SET state = 'merged' WHERE id = ?1").bind(uncounted).run();
    expect((await world.engineer.call("worktree_deleted", { lane_id: uncounted })).data).toEqual({
      error: { code: "conflict", message: "unpushed_or_dirty" },
    });
    expect(laneIn(await projectOf(world.frontDesk, world.projectA), uncounted)).toMatchObject({ worktree_deleted_at: null });
  });
});

describe("project boundary", () => {
  it("answers a lane from another project exactly like an unknown id and changes nothing", async () => {
    const world = await buildWorld();
    const before = await projectOf(world.frontDesk, world.projectB);
    const unknown = crypto.randomUUID();

    const calls: readonly (readonly [string, Record<string, unknown>])[] = [
      ["claim_lane", claimArgs(world.laneB)],
      ["checkpoint", wipArgs(world.laneB)],
      ["pause_for_limit", wipArgs(world.laneB)],
      ["close_lane", { lane_id: world.laneB, outcome: "merged", dirty_files: 0, unpushed_commits: 0 }],
      ["worktree_deleted", { lane_id: world.laneB }],
    ];
    for (const [name, args] of calls) {
      const foreign = await world.engineer.call(name, args);
      const missing = await world.engineer.call(name, { ...args, lane_id: unknown });
      expect(foreign).toEqual(missing);
      expect((foreign.data.error as { code: string }).code).toBe("not_found");
    }

    expect(await projectOf(world.frontDesk, world.projectB)).toEqual(before);
  });
});

describe("old lanes", () => {
  it("reads a lane inserted with only the original columns and refuses to claim it", async () => {
    const frontDesk = await bot("front_desk");
    const slug = unique("example-old");
    const project = await idOf(frontDesk.call("create_project", { name: "Example Old", slug }));
    const item = await idOf(frontDesk.call("create_backlog_item", { project_id: project, title: "Old item", chat_url: CHAT }));
    const lane = crypto.randomUUID();
    await env.DB.prepare("INSERT INTO lanes (id, backlog_item_id, project_id, name, created_at) VALUES (?1, ?2, ?3, 'Old lane', ?4)")
      .bind(lane, item, project, 1_700_000_000_000)
      .run();
    const engineer = await bot("engineer", [slug]);

    expect(laneIn(await projectOf(frontDesk, project), lane)).toMatchObject({
      name: "Old lane",
      slug: null,
      repo: null,
      branch: null,
      worktree_path: null,
      state: null,
      state_at: null,
      last_wip_sha: null,
      last_wip_at: null,
      dirty_files: null,
      unpushed_commits: null,
      notes: null,
      model: null,
      effort: null,
      attempts: null,
      pr_url: null,
      worktree_deleted_at: null,
    });
    expect((await engineer.call("claim_lane", claimArgs(lane))).data).toEqual({
      error: { code: "conflict", message: "lane_unidentified" },
    });
  });
});

describe("tool roles", () => {
  it("gives the engineer exactly the run tools and hides the run tools from every other role", async () => {
    const world = await buildWorld();

    expect(await world.engineer.toolNames()).toEqual([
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

    for (const [caller, name, args] of [
      [world.engineer, "finish_task", { task_id: world.laneA }],
      [world.engineer, "create_lane", { backlog_item_id: world.itemA, name: "x", slug: "x", repo: "example" }],
      [world.engineer, "raise_flag", { target: { kind: "task", id: world.laneA }, reason: "x", chat_url: CHAT }],
    ] as const) {
      await expect(caller.call(name, args)).rejects.toThrow(`Tool ${name} not found`);
    }

    for (const caller of [world.frontDesk, world.ba]) {
      await expect(caller.call("claim_lane", claimArgs(world.laneA))).rejects.toThrow("Tool claim_lane not found");
    }

    const coordinatorTools = await world.coordinatorA.toolNames();
    expect(coordinatorTools).toContain("create_lane");
    expect(coordinatorTools).toContain("close_lane");
    expect(coordinatorTools).not.toContain("claim_lane");

    expect(laneIn(await projectOf(world.frontDesk, world.projectA), world.laneA)).toMatchObject({
      slug: "lane-a",
      repo: "example",
      branch: "lane-a",
      worktree_path: "~/wt/example/lane-a",
      state: "new",
    });

    expect((await world.engineer.call("claim_lane", { ...claimArgs(world.laneA), extra: true })).isError).toBe(true);
    expect(laneIn(await projectOf(world.frontDesk, world.projectA), world.laneA)).toMatchObject({ state: "new", attempts: null });
  });
});
