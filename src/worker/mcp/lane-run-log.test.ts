import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { connectMcp, issueToken } from "../test/mcp";

let counter = 0;
function unique(prefix: string) {
  counter += 1;
  return `${prefix}-${counter}`;
}

async function bot(role: "front_desk" | "coordinator" | "engineer", projectSlugs: string[] = []) {
  return connectMcp(await issueToken(unique(`example-${role}`), role, projectSlugs));
}

async function idOf(outcome: Promise<{ data: Record<string, unknown> }>) {
  const { id } = (await outcome).data;
  if (typeof id !== "string") throw new Error("the tool did not return an id");
  return id;
}

const CHAT = "https://chat.example.com/room/1";
const FUTURE = "2035-06-01T00:00:00.000Z";

/** Project A with lanes X and Y, project B with lane Z. Engineer A is bound to A only, engineer B to B only. */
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
  const laneX = await idOf(coordinatorA.call("create_lane", { backlog_item_id: itemA, name: "Lane X", slug: "lane-x", repo: "example" }));
  const laneY = await idOf(coordinatorA.call("create_lane", { backlog_item_id: itemA, name: "Lane Y", slug: "lane-y", repo: "example" }));
  const laneZ = await idOf(coordinatorB.call("create_lane", { backlog_item_id: itemB, name: "Lane Z", slug: "lane-z", repo: "example" }));
  return { coordinatorA, engineerA: await bot("engineer", [slugA]), engineerB: await bot("engineer", [slugB]), laneX, laneY, laneZ };
}

type RunRow = { lane_id: string; started_at: number; ended_at: number | null; end_reason: string | null; model: string | null; attempt: number | null };

async function runs() {
  const { results } = await env.DB.prepare("SELECT lane_id, started_at, ended_at, end_reason, model, attempt FROM lane_run_log ORDER BY rowid").all<RunRow>();
  return results;
}

/** Lane and end reason of every run row, oldest first; null while the run is open. */
async function reasons() {
  return (await runs()).map((run) => [run.lane_id, run.end_reason]);
}

const claim = (laneId: string, model = "example-model") => ({ lane_id: laneId, model, effort: "high" });
const wip = (laneId: string) => ({ lane_id: laneId, commit_sha: "abc1234", notes: "Saved work", dirty_files: 0, unpushed_commits: 1 });
const close = (laneId: string, outcome: "merged" | "dropped") => ({ lane_id: laneId, outcome, dirty_files: 0, unpushed_commits: 0 });

beforeEach(async () => {
  await env.DB.batch([env.DB.prepare("DELETE FROM runner"), env.DB.prepare("DELETE FROM lane_run_log")]);
});

// The run log invariant: whatever happened, at most one run is open.
afterEach(async () => {
  const open = await env.DB.prepare("SELECT count(*) AS open FROM lane_run_log WHERE ended_at IS NULL").first<{ open: number }>();
  expect(open?.open).toBeLessThanOrEqual(1);
});

describe("claiming opens a run", () => {
  it("opens one run with the model and the attempt the claim counts", async () => {
    const { engineerA, laneX } = await buildWorld();

    await engineerA.call("claim_lane", claim(laneX, "model-one"));

    expect(await runs()).toEqual([{ lane_id: laneX, started_at: expect.any(Number), ended_at: null, end_reason: null, model: "model-one", attempt: 1 }]);
  });

  it("supersedes the open run when the same lane claims again", async () => {
    const { engineerA, laneX } = await buildWorld();

    await engineerA.call("claim_lane", claim(laneX, "model-one"));
    await engineerA.call("claim_lane", claim(laneX, "model-two"));

    const [first, second] = await runs();
    expect(first).toMatchObject({ lane_id: laneX, end_reason: "superseded", ended_at: expect.any(Number), attempt: 1 });
    expect(second).toMatchObject({ lane_id: laneX, end_reason: null, ended_at: null, model: "model-two", attempt: 2 });
  });

  it("supersedes the run of a lane whose lease ran out when another lane claims", async () => {
    const { engineerA, laneX, laneY } = await buildWorld();

    await engineerA.call("claim_lane", claim(laneX));
    await env.DB.prepare("UPDATE runner SET lease_expires_at = 0 WHERE id = 1").run();
    await engineerA.call("claim_lane", claim(laneY));

    expect(await reasons()).toEqual([
      [laneX, "superseded"],
      [laneY, null],
    ]);
  });

  it("keeps a run open after its lease runs out until a later claim", async () => {
    const { engineerA, laneX } = await buildWorld();

    await engineerA.call("claim_lane", claim(laneX));
    await env.DB.prepare("UPDATE runner SET lease_expires_at = 0 WHERE id = 1").run();

    expect(await reasons()).toEqual([[laneX, null]]);
  });
});

describe("refused claims write nothing", () => {
  it("writes nothing while another lane holds a live lease", async () => {
    const { engineerA, laneX, laneY } = await buildWorld();
    await engineerA.call("claim_lane", claim(laneX));
    const before = await runs();

    expect((await engineerA.call("claim_lane", claim(laneY))).data).toMatchObject({ error: { message: "runner_busy" } });
    expect(await runs()).toEqual(before);
  });

  it("writes nothing while the usage block holds", async () => {
    const { engineerA, laneX, laneY } = await buildWorld();
    await engineerA.call("claim_lane", claim(laneX));
    await engineerA.call("pause_for_limit", { ...wip(laneX), resume_after: FUTURE });
    const before = await runs();

    for (const laneId of [laneX, laneY]) {
      expect((await engineerA.call("claim_lane", claim(laneId))).data).toMatchObject({ error: { message: "paused_usage_limit" } });
    }
    expect(await runs()).toEqual(before);
  });

  it("writes nothing for a closed lane", async () => {
    const { engineerA, laneX } = await buildWorld();
    await engineerA.call("close_lane", close(laneX, "dropped"));

    expect((await engineerA.call("claim_lane", claim(laneX))).data).toMatchObject({ error: { message: "lane_closed" } });
    expect(await runs()).toEqual([]);
  });

  it("writes nothing for a lane outside the token's projects, and cannot end another project's run", async () => {
    const { engineerA, engineerB, laneZ } = await buildWorld();
    await engineerB.call("claim_lane", claim(laneZ));
    const before = await runs();

    for (const [name, args] of [
      ["claim_lane", claim(laneZ)],
      ["checkpoint", { ...wip(laneZ), end_run: true }],
      ["pause_for_limit", wip(laneZ)],
      ["close_lane", close(laneZ, "merged")],
    ] as const) {
      expect(((await engineerA.call(name, args)).data.error as { code: string }).code).toBe("not_found");
    }
    expect(await runs()).toEqual(before);
  });
});

describe("ending a run", () => {
  it("ends the run on a checkpoint with end_run, and a plain checkpoint changes nothing", async () => {
    const { engineerA, laneX } = await buildWorld();
    await engineerA.call("claim_lane", claim(laneX));

    await engineerA.call("checkpoint", wip(laneX));
    expect(await reasons()).toEqual([[laneX, null]]);

    await engineerA.call("checkpoint", { ...wip(laneX), end_run: true });
    expect(await reasons()).toEqual([[laneX, "ended"]]);
    expect((await runs())[0]?.ended_at).toEqual(expect.any(Number));
  });

  it("ends the run on a pause for the usage limit", async () => {
    const { engineerA, laneX } = await buildWorld();
    await engineerA.call("claim_lane", claim(laneX));

    await engineerA.call("pause_for_limit", wip(laneX));

    expect(await reasons()).toEqual([[laneX, "paused_usage_limit"]]);
  });

  it.each(["merged", "dropped"] as const)("ends the run when the lane closes as %s, and closing again writes nothing", async (outcome) => {
    const { engineerA, laneX } = await buildWorld();
    await engineerA.call("claim_lane", claim(laneX));

    await engineerA.call("close_lane", close(laneX, outcome));
    expect(await reasons()).toEqual([[laneX, outcome]]);
    const after = await runs();

    expect((await engineerA.call("close_lane", close(laneX, outcome))).data).toEqual({ outcome: "unchanged", state: outcome });
    expect(await runs()).toEqual(after);
  });

  it("ends only the closing lane's own run, leaving the running lane's run open", async () => {
    const { coordinatorA, engineerA, laneX, laneY } = await buildWorld();
    await engineerA.call("claim_lane", claim(laneX));
    await engineerA.call("checkpoint", { ...wip(laneX), end_run: true });
    await engineerA.call("claim_lane", claim(laneY));

    await coordinatorA.call("close_lane", close(laneX, "merged"));

    expect(await reasons()).toEqual([
      [laneX, "ended"],
      [laneY, null],
    ]);
  });

  it("ends the stale run of a lane that is not running when it closes", async () => {
    const { coordinatorA, engineerA, laneX, laneY } = await buildWorld();
    await engineerA.call("claim_lane", claim(laneX));
    await env.DB.prepare("UPDATE runner SET lane_id = NULL, holder = NULL, lease_expires_at = NULL WHERE id = 1").run();

    await coordinatorA.call("close_lane", close(laneY, "dropped"));
    expect(await reasons()).toEqual([[laneX, null]]);

    await coordinatorA.call("close_lane", close(laneX, "dropped"));
    expect(await reasons()).toEqual([[laneX, "dropped"]]);
  });
});
