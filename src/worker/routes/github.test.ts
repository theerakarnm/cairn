import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { app } from "../app";
import type { OverviewResponse } from "../board/shape-overview";
import type { LanePage, ProjectPage } from "../board/shape-project";
import { apiAs } from "../test/api";
import { pullRequestPayload, pushPayload, signGithubBody } from "../test/github";
import { connectMcp, issueToken } from "../test/mcp";
import { TEST_ORIGIN, testEnv } from "../test/test-browser";
import { createTestUser } from "../test/users";

const WEBHOOK_URL = `${TEST_ORIGIN}/api/github/webhook`;

let counter = 0;
function unique(prefix: string) {
  counter += 1;
  return `${prefix}-${counter}`;
}

type SendOptions = { deliveryId?: string; signature?: string | null; bindings?: Env };

/** Sends a webhook delivery the way GitHub does: the raw JSON body, signed, with GitHub's headers. */
async function sendGithub(event: string, payload: unknown, { deliveryId = crypto.randomUUID(), signature, bindings = testEnv }: SendOptions = {}) {
  const body = typeof payload === "string" ? payload : JSON.stringify(payload);
  const signed = signature === undefined ? await signGithubBody(body) : signature;
  const headers: Record<string, string> = { "Content-Type": "application/json", "X-GitHub-Event": event, "X-GitHub-Delivery": deliveryId };
  if (signed !== null) headers["X-Hub-Signature-256"] = signed;
  return app.request(WEBHOOK_URL, { method: "POST", headers, body }, bindings);
}

/** A project the front desk made with its own made-up repo, written in GitHub's mixed case. */
async function linkedProject() {
  const slug = unique("example-github");
  const fullName = `Example-Owner/${slug}`;
  const frontDesk = await connectMcp(await issueToken(unique("example-front-desk"), "front_desk"));
  const created = await frontDesk.call("create_project", { name: "Example", slug, repo: fullName });
  return { projectId: String(created.data.id), slug, fullName };
}

type Project = Awaited<ReturnType<typeof linkedProject>>;

async function boardRows(projectId: string) {
  const count = (table: string) =>
    env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE project_id = ?1`)
      .bind(projectId)
      .first<{ n: number }>()
      .then((row) => row?.n);
  return { backlogItems: await count("backlog_items"), lanes: await count("lanes"), tasks: await count("tasks") };
}

const NO_ROWS = { backlogItems: 0, lanes: 0, tasks: 0 };

async function deliveryStored(deliveryId: string) {
  return (await env.DB.prepare("SELECT id FROM github_deliveries WHERE id = ?1").bind(deliveryId).first()) !== null;
}

const pushTo = (project: Project, branch: string, fields: Parameters<typeof pushPayload>[0] = {}) =>
  pushPayload({ fullName: project.fullName, ref: `refs/heads/${branch}`, ...fields });

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM runner").run();
});

describe("GitHub webhook signature", () => {
  it("refuses an unsigned or wrongly signed delivery with 401 and writes nothing", async () => {
    const project = await linkedProject();
    const payload = pushTo(project, "lane/forged-api");
    const deliveryId = crypto.randomUUID();

    const unsigned = await sendGithub("push", payload, { deliveryId, signature: null });
    const wrongSecret = await sendGithub("push", payload, { deliveryId, signature: await signGithubBody(JSON.stringify(payload), "dummy_other_secret") });
    const otherBody = await sendGithub("push", payload, { deliveryId, signature: await signGithubBody("{}") });

    for (const response of [unsigned, wrongSecret, otherBody]) {
      expect(response.status).toBe(401);
      expect(await response.json()).toMatchObject({ error: { code: "UNAUTHORIZED" } });
    }
    expect(await boardRows(project.projectId)).toEqual(NO_ROWS);
    expect(await deliveryStored(deliveryId)).toBe(false);
  });

  it("answers 500 and writes nothing when the Worker has no webhook secret, even for a signed delivery", async () => {
    const project = await linkedProject();
    const deliveryId = crypto.randomUUID();

    const response = await sendGithub("push", pushTo(project, "lane/unset-api"), { deliveryId, bindings: { ...testEnv, GITHUB_WEBHOOK_SECRET: "" } });

    expect(response.status).toBe(500);
    expect(await boardRows(project.projectId)).toEqual(NO_ROWS);
    expect(await deliveryStored(deliveryId)).toBe(false);
  });

  it("refuses a body GitHub says is over 25 MB with 413 before reading it, and writes nothing", async () => {
    const project = await linkedProject();
    const deliveryId = crypto.randomUUID();
    const body = JSON.stringify(pushTo(project, "lane/huge-api"));
    const headers = {
      "Content-Type": "application/json",
      "Content-Length": String(25 * 1024 * 1024 + 1),
      "X-GitHub-Event": "push",
      "X-GitHub-Delivery": deliveryId,
      "X-Hub-Signature-256": await signGithubBody(body),
    };

    const response = await app.request(WEBHOOK_URL, { method: "POST", headers, body }, testEnv);

    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({ error: { code: "PAYLOAD_TOO_LARGE" } });
    expect(await boardRows(project.projectId)).toEqual(NO_ROWS);
    expect(await deliveryStored(deliveryId)).toBe(false);
  });

  it("refuses a signed body that is not JSON with 400", async () => {
    const response = await sendGithub("push", "not json");

    expect(response.status).toBe(400);
  });
});

describe("GitHub webhook answers", () => {
  it("answers ping with 200", async () => {
    const response = await sendGithub("ping", { zen: "Keep it logically awesome.", hook_id: 1 });

    expect(response.status).toBe(200);
  });

  it("answers 204 and creates nothing for other events, tags, deleted and protected branches, and forks", async () => {
    const project = await linkedProject();
    const ignored: [string, unknown][] = [
      ["issues", { action: "opened" }],
      ["push", pushTo(project, "develop")],
      ["push", pushTo(project, "main")],
      ["push", { ...pushTo(project, "lane/x"), ref: "refs/tags/v1.0.0" }],
      ["push", pushTo(project, "lane/gone-api", { deleted: true, after: "0".repeat(40) })],
      ["pull_request", pullRequestPayload({ fullName: project.fullName, headRepo: "someone-else/fork" })],
    ];

    for (const [event, payload] of ignored) {
      expect((await sendGithub(event, payload)).status).toBe(204);
    }
    expect(await boardRows(project.projectId)).toEqual(NO_ROWS);
  });

  it("accepts a delivery for a repo with no project with 202 and writes nothing", async () => {
    const deliveryId = crypto.randomUUID();

    const response = await sendGithub("push", pushPayload({ fullName: `example-owner/${unique("unlinked")}` }), { deliveryId });

    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ outcome: "no_project" });
    expect(await deliveryStored(deliveryId)).toBe(false);
  });

  it("answers a redelivery with 200 and writes nothing the second time", async () => {
    const project = await linkedProject();
    const deliveryId = crypto.randomUUID();
    const payload = pushTo(project, "lane/retry-api");

    const first = await sendGithub("push", payload, { deliveryId });
    const again = await sendGithub("push", payload, { deliveryId });

    expect([first.status, again.status]).toEqual([200, 200]);
    expect(await first.json()).toEqual({ outcome: "applied" });
    expect(await again.json()).toEqual({ outcome: "duplicate" });
    expect(await boardRows(project.projectId)).toEqual({ backlogItems: 1, lanes: 1, tasks: 1 });
  });
});

describe("GitHub webhook deliveries on a branch whose task has ended", () => {
  /** The rows a delivery could change, so a test can show it changed none. */
  async function boardOf(projectId: string) {
    const lanes = await env.DB.prepare("SELECT id, state, pr_url, last_wip_sha FROM lanes WHERE project_id = ?1 ORDER BY id").bind(projectId).all();
    const tasks = await env.DB.prepare("SELECT id, status, pr_url, title, chat_url, finished_at FROM tasks WHERE project_id = ?1 ORDER BY id")
      .bind(projectId)
      .all();
    const events = await env.DB.prepare("SELECT COUNT(*) AS n FROM task_events WHERE task_id IN (SELECT id FROM tasks WHERE project_id = ?1)")
      .bind(projectId)
      .first<{ n: number }>();
    return { lanes: lanes.results, tasks: tasks.results, events: events?.n, rows: await boardRows(projectId) };
  }

  async function storedOutcome(deliveryId: string) {
    return env.DB.prepare("SELECT outcome, reason FROM github_deliveries WHERE id = ?1").bind(deliveryId).first();
  }

  /** A branch with a lane and a task that PR 7 merged (`done`) or closed without a merge (`cancelled`). */
  async function endedBranch(project: Project, branch: string, merged: boolean) {
    expect((await sendGithub("pull_request", pullRequestPayload({ fullName: project.fullName, branch }))).status).toBe(200);
    const closed = await sendGithub("pull_request", pullRequestPayload({ fullName: project.fullName, branch, action: "closed", merged }));
    expect(closed.status).toBe(200);
  }

  it.each([
    ["done", true, "task_done"],
    ["cancelled", false, "task_cancelled"],
  ] as const)("answers 200 ignored for a new PR on a branch whose task is %s, stores the reason and changes nothing", async (_status, merged, reason) => {
    const project = await linkedProject();
    const branch = `lane/ended-${reason}-api`;
    await endedBranch(project, branch, merged);
    const before = await boardOf(project.projectId);
    const deliveryId = crypto.randomUUID();

    const response = await sendGithub("pull_request", pullRequestPayload({ fullName: project.fullName, branch, number: 8, sha: "e".repeat(40) }), { deliveryId });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ outcome: "ignored", reason });
    expect(await storedOutcome(deliveryId)).toEqual({ outcome: "ignored", reason });
    expect(await boardOf(project.projectId)).toEqual(before);
  });

  it("answers 200 ignored for a push after the merge, stores the reason and changes nothing", async () => {
    const project = await linkedProject();
    await endedBranch(project, "lane/merged-push-api", true);
    const before = await boardOf(project.projectId);
    const deliveryId = crypto.randomUUID();

    const response = await sendGithub("push", pushTo(project, "lane/merged-push-api", { after: "e".repeat(40) }), { deliveryId });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ outcome: "ignored", reason: "task_done" });
    expect(await storedOutcome(deliveryId)).toEqual({ outcome: "ignored", reason: "task_done" });
    expect(await boardOf(project.projectId)).toEqual(before);
  });
});

describe("a lane GitHub made, seen through MCP", () => {
  type TaskRead = { status: string; events: { kind: string; actor_role: string }[]; checklist: { id: string; done_by_role: string | null }[] };

  it("shows GitHub's moves in the task history, and still takes a coordinator checklist and an engineer tick", async () => {
    const project = await linkedProject();
    const coordinator = await connectMcp(await issueToken(unique("example-coordinator"), "coordinator", [project.slug]));
    const engineer = await connectMcp(await issueToken(unique("example-engineer"), "engineer", [project.slug]));

    expect((await sendGithub("push", pushTo(project, "lane/seen-api"))).status).toBe(200);
    expect((await sendGithub("pull_request", pullRequestPayload({ fullName: project.fullName, branch: "lane/seen-api" }))).status).toBe(200);

    const { lanes } = (await coordinator.call("get_project", { project_id: project.projectId })).data as { lanes: { id: string }[] };
    const [lane] = lanes;
    const { tasks } = (await coordinator.call("get_lane", { lane_id: lane?.id })).data as { tasks: { id: string }[] };
    const taskId = tasks[0]?.id;
    const history = (await coordinator.call("get_task", { task_id: taskId })).data as TaskRead;
    expect(history.status).toBe("pr_open");
    expect(history.events).toMatchObject([
      { kind: "created", actor_role: "github" },
      { kind: "pr_opened", actor_role: "github" },
    ]);

    expect((await coordinator.call("set_checklist", { task_id: taskId, items: ["Write the handler"] })).isError).toBe(false);
    expect((await engineer.call("claim_lane", { lane_id: lane?.id, model: "example-model", effort: "high" })).isError).toBe(false);
    const [item] = ((await coordinator.call("get_task", { task_id: taskId })).data as TaskRead).checklist;
    expect((await engineer.call("tick_item", { task_id: taskId, item_id: item?.id })).data).toEqual({ outcome: "ticked" });
    const ticked = (await coordinator.call("get_task", { task_id: taskId })).data as TaskRead;
    expect(ticked.checklist[0]?.done_by_role).toBe("engineer");
  });
});

describe("a lane GitHub started, on the owner's pages", () => {
  it("is running but not stale on the project page, the lane page and the overview, since no run lease is due", async () => {
    const project = await linkedProject();
    expect((await sendGithub("push", pushTo(project, "lane/started-api"))).status).toBe(200);
    const owner = apiAs(await createTestUser());

    const page = await (await owner.get(`/api/projects/${project.slug}`)).json<ProjectPage>();
    const [lane] = page.features.flatMap((feature) => feature.lanes);
    const lanePage = await (await owner.get(`/api/projects/${project.slug}/lanes/lane-started-api`)).json<LanePage>();
    const overview = await (await owner.get("/api/overview")).json<OverviewResponse>();
    const row = overview.projects.find((entry) => entry.slug === project.slug);

    expect(lane).toMatchObject({ state: "running", isStale: false });
    expect(lanePage.lane).toMatchObject({ state: "running", isStale: false });
    expect(row).toMatchObject({ isRunning: true, hasStale: false });
    expect(row?.items.doing.map((item) => item.isStale)).toEqual([false]);
  });
});
