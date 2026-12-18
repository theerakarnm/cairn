import { env } from "cloudflare:test";
import { asc, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { parseGithubDelivery } from "../github/delivery";
import { pullRequestPayload, pushPayload } from "../test/github";
import { createBacklogItem } from "./backlog-items";
import { createDb } from "./client";
import { applyGithubDelivery } from "./github-deliveries";
import { claimLane } from "./lane-runs";
import { createLane } from "./lanes";
import { createProject } from "./projects";
import { backlogItems, githubDeliveries, lanes, runner, taskEvents, tasks } from "./schema";
import { createTask } from "./tasks";

const db = createDb(env.DB);
const ALL = { kind: "all" } as const;
const CHAT = "https://chat.example.com/room/1";

let counter = 0;
function unique(prefix: string) {
  counter += 1;
  return `${prefix}-${counter}`;
}

/** A project linked to its own made-up repo, so tests never share board rows. */
async function linkedProject() {
  const name = unique("example-repo");
  const created = await createProject(db, { name: "Example", slug: unique("example") });
  if (created.outcome !== "created") throw new Error("the test project was not created");
  await env.DB.prepare("UPDATE projects SET repo = ?1 WHERE id = ?2").bind(`example-owner/${name}`, created.id).run();
  return { projectId: created.id, fullName: `Example-Owner/${name}`, name };
}

type Project = Awaited<ReturnType<typeof linkedProject>>;

async function deliver(event: "push" | "pull_request", payload: unknown, deliveryId: string = crypto.randomUUID()) {
  const parsed = parseGithubDelivery(event, payload);
  if (parsed.kind !== "push" && parsed.kind !== "pull_request") throw new Error(`the test payload parsed as ${parsed.kind}`);
  return applyGithubDelivery(db, { deliveryId, event: parsed, now: Date.now() });
}

const pushTo = (project: Project, branch: string, fields: Parameters<typeof pushPayload>[0] = {}) =>
  deliver("push", pushPayload({ fullName: project.fullName, ref: `refs/heads/${branch}`, ...fields }));

const prOn = (project: Project, branch: string, fields: Parameters<typeof pullRequestPayload>[0] = {}) =>
  deliver("pull_request", pullRequestPayload({ fullName: project.fullName, branch, ...fields }));

function lanesOf(projectId: string) {
  return db.select().from(lanes).where(eq(lanes.projectId, projectId)).orderBy(asc(lanes.createdAt), asc(lanes.id));
}

function itemsOf(projectId: string) {
  return db.select().from(backlogItems).where(eq(backlogItems.projectId, projectId)).orderBy(asc(backlogItems.createdAt));
}

function tasksOf(laneId: string) {
  return db.select().from(tasks).where(eq(tasks.laneId, laneId));
}

async function onlyLane(projectId: string) {
  const all = await lanesOf(projectId);
  expect(all).toHaveLength(1);
  const [lane] = all;
  if (!lane) throw new Error("no lane");
  const laneTasks = await tasksOf(lane.id);
  expect(laneTasks).toHaveLength(1);
  const [task] = laneTasks;
  if (!task) throw new Error("no task");
  return { lane, task };
}

function eventsOf(taskId: string) {
  return db
    .select({ kind: taskEvents.kind, actorRole: taskEvents.actorRole, note: taskEvents.note })
    .from(taskEvents)
    .where(eq(taskEvents.taskId, taskId))
    .orderBy(asc(taskEvents.at), asc(taskEvents.id));
}

const PR_URL_7 = (project: Project) => `https://github.com/${project.fullName}/pull/7`;

async function storedDelivery(deliveryId: string) {
  const [row] = await db
    .select({ outcome: githubDeliveries.outcome, reason: githubDeliveries.reason })
    .from(githubDeliveries)
    .where(eq(githubDeliveries.id, deliveryId));
  return row;
}

beforeEach(async () => {
  await env.DB.prepare("DELETE FROM runner").run();
});

describe("a push GitHub delivers", () => {
  it("files a new lane branch under a GitHub item in the queue, with a running lane and an in-progress task", async () => {
    const project = await linkedProject();

    expect(await pushTo(project, "lane/token-settings-api", { after: "f".repeat(40) })).toMatchObject({ outcome: "applied" });

    const [item] = await itemsOf(project.projectId);
    expect(item).toMatchObject({ title: "GitHub: token-settings", column: "queue", chatUrl: `https://github.com/${project.fullName}` });
    const { lane, task } = await onlyLane(project.projectId);
    expect(lane).toMatchObject({
      backlogItemId: item?.id,
      name: "lane/token-settings-api",
      slug: "lane-token-settings-api",
      repo: `example-owner/${project.name}`,
      branch: "lane/token-settings-api",
      worktreePath: null,
      state: "running",
      lastWipSha: "f".repeat(40),
      prUrl: null,
    });
    expect(task).toMatchObject({
      title: "lane/token-settings-api",
      status: "in_progress",
      chatUrl: `https://github.com/${project.fullName}/tree/lane/token-settings-api`,
      finishedAt: null,
    });
    expect(await eventsOf(task.id)).toEqual([{ kind: "created", actorRole: "github", note: null }]);
  });

  it("puts every lane of one feature under the same item", async () => {
    const project = await linkedProject();

    await pushTo(project, "lane/token-settings-api");
    await pushTo(project, "lane/token-settings-ui");
    await pushTo(project, "feature/token-settings");

    const items = await itemsOf(project.projectId);
    expect(items.map((item) => item.title)).toEqual(["GitHub: token-settings"]);
    const featureLanes = await lanesOf(project.projectId);
    expect(featureLanes.map((lane) => lane.branch)).toEqual(["lane/token-settings-api", "lane/token-settings-ui", "feature/token-settings"]);
    expect(new Set(featureLanes.map((lane) => lane.backlogItemId))).toEqual(new Set([items[0]?.id]));
  });

  it("files a lane under the item its Cairn-Item line names, and passes over an item of another project", async () => {
    const project = await linkedProject();
    const other = await linkedProject();
    const own = await createBacklogItem(db, ALL, { projectId: project.projectId, title: "Own item", chatUrl: CHAT });
    const foreign = await createBacklogItem(db, ALL, { projectId: other.projectId, title: "Foreign item", chatUrl: CHAT });
    if (own.outcome !== "created" || foreign.outcome !== "created") throw new Error("items not created");

    await pushTo(project, "lane/named-api", { messages: [`Start\n\nCairn-Item: ${own.id}`] });
    await pushTo(project, "lane/stray-api", { messages: [`Start\n\nCairn-Item: ${foreign.id}`] });

    const [named, stray] = await lanesOf(project.projectId);
    expect(named?.backlogItemId).toBe(own.id);
    const items = await itemsOf(project.projectId);
    expect(stray?.backlogItemId).toBe(items.find((item) => item.title === "GitHub: stray")?.id);
    expect(await lanesOf(other.projectId)).toEqual([]);
  });

  it("updates the lane a coordinator made for the same repo folder and branch, and adds no second lane", async () => {
    const project = await linkedProject();
    const item = await createBacklogItem(db, ALL, { projectId: project.projectId, title: "Planned", chatUrl: CHAT });
    if (item.outcome !== "created") throw new Error("item not created");
    const made = await createLane(db, ALL, Date.now(), { backlogItemId: item.id, name: "API", slug: "api", repo: project.name, branch: "lane/planned-api" });
    if (made.outcome !== "created") throw new Error("lane not created");
    const coordinatorTask = await createTask(db, ALL, "coordinator", { laneId: made.id, title: "Build the API", description: null, chatUrl: CHAT });
    if (coordinatorTask.outcome !== "created") throw new Error("task not created");

    await pushTo(project, "lane/planned-api");
    await prOn(project, "lane/planned-api", { title: "Add the planned API" });

    const { lane, task } = await onlyLane(project.projectId);
    expect(lane).toMatchObject({ id: made.id, state: "running", worktreePath: `~/wt/${project.name}/api`, prUrl: PR_URL_7(project) });
    // The coordinator's title and chat link stay; GitHub only moves the task.
    expect(task).toMatchObject({ id: coordinatorTask.id, title: "Build the API", chatUrl: CHAT, status: "pr_open", prUrl: PR_URL_7(project) });
    expect(await itemsOf(project.projectId)).toHaveLength(1);
  });

  it("writes nothing for a repo no project names", async () => {
    const deliveryId = crypto.randomUUID();
    const result = await deliver("push", pushPayload({ fullName: `example-owner/${unique("unlinked")}` }), deliveryId);

    expect(result).toEqual({ outcome: "no_project" });
    expect(await db.select().from(githubDeliveries).where(eq(githubDeliveries.id, deliveryId))).toEqual([]);
  });

  it("writes nothing the second time the same delivery arrives", async () => {
    const project = await linkedProject();
    const deliveryId = crypto.randomUUID();
    const payload = pushPayload({ fullName: project.fullName, ref: "refs/heads/lane/again-api" });

    expect(await deliver("push", payload, deliveryId)).toMatchObject({ outcome: "applied" });
    expect(await deliver("push", payload, deliveryId)).toEqual({ outcome: "duplicate" });

    const { task } = await onlyLane(project.projectId);
    expect(await eventsOf(task.id)).toHaveLength(1);
    expect(await storedDelivery(deliveryId)).toEqual({ outcome: "applied", reason: null });
  });

  it("gives each of two branches whose slugs clash its own lane and task, and each later event finds its own lane", async () => {
    const project = await linkedProject();

    expect(await pushTo(project, "feature/a/b", { after: "a".repeat(40) })).toEqual({ outcome: "applied" });
    expect(await pushTo(project, "feature/a-b", { after: "b".repeat(40) })).toEqual({ outcome: "applied" });
    await pushTo(project, "feature/a/b", { after: "c".repeat(40) });
    await prOn(project, "feature/a-b", { sha: "d".repeat(40) });

    const [slashed, dashed] = await lanesOf(project.projectId);
    expect(slashed).toMatchObject({ branch: "feature/a/b", slug: "feature-a-b", lastWipSha: "c".repeat(40), prUrl: null });
    expect(dashed).toMatchObject({ branch: "feature/a-b", slug: expect.stringMatching(/^feature-a-b-[0-9a-f]{6}$/), lastWipSha: "d".repeat(40) });
    expect(dashed?.prUrl).toBe(PR_URL_7(project));
    const [slashedTasks, dashedTasks] = await Promise.all([tasksOf(slashed?.id ?? ""), tasksOf(dashed?.id ?? "")]);
    expect(slashedTasks.map((task) => task.status)).toEqual(["in_progress"]);
    expect(dashedTasks.map((task) => task.status)).toEqual(["pr_open"]);
  });

  it("stores a delivery as ignored for a slug conflict when both slugs the branch could take are held", async () => {
    const project = await linkedProject();
    const item = await createBacklogItem(db, ALL, { projectId: project.projectId, title: "Planned", chatUrl: CHAT });
    if (item.outcome !== "created") throw new Error("item not created");
    // The second slug is the first one plus the first 6 hex characters of sha256("lane/blocked-api").
    for (const [slug, branch] of [
      ["lane-blocked-api", "other/one"],
      ["lane-blocked-api-3e2f1f", "other/two"],
    ] as const) {
      expect(await createLane(db, ALL, Date.now(), { backlogItemId: item.id, name: slug, slug, repo: project.name, branch })).toMatchObject({
        outcome: "created",
      });
    }
    const deliveryId = crypto.randomUUID();

    const result = await deliver("push", pushPayload({ fullName: project.fullName, ref: "refs/heads/lane/blocked-api" }), deliveryId);

    expect(result).toEqual({ outcome: "ignored", reason: "slug_conflict" });
    expect(await storedDelivery(deliveryId)).toEqual({ outcome: "ignored", reason: "slug_conflict" });
    expect((await lanesOf(project.projectId)).map((lane) => lane.branch)).toEqual(["other/one", "other/two"]);
  });
});

describe("a pull request GitHub delivers", () => {
  it("moves a lane from push to open PR to merged, with one GitHub event per move", async () => {
    const project = await linkedProject();
    const branch = "lane/flow-api";

    await pushTo(project, branch, { after: "a".repeat(40) });
    await prOn(project, branch, { action: "opened", sha: "a".repeat(40), title: "Add the flow API" });
    await pushTo(project, branch, { after: "c".repeat(40) });
    await prOn(project, branch, { action: "synchronize", sha: "c".repeat(40), title: "Add the flow API" });
    await prOn(project, branch, { action: "closed", merged: true, sha: "c".repeat(40), title: "Add the flow API" });

    const { lane, task } = await onlyLane(project.projectId);
    expect(lane).toMatchObject({ state: "merged", prUrl: PR_URL_7(project), lastWipSha: "c".repeat(40) });
    expect(task).toMatchObject({ status: "done", prUrl: PR_URL_7(project), title: "Add the flow API", chatUrl: PR_URL_7(project) });
    expect(task.finishedAt).toEqual(expect.any(Number));
    expect(await eventsOf(task.id)).toEqual([
      { kind: "created", actorRole: "github", note: null },
      { kind: "pr_opened", actorRole: "github", note: null },
      { kind: "pr_updated", actorRole: "github", note: null },
      { kind: "finished", actorRole: "github", note: null },
    ]);
  });

  it("cancels the task and drops the lane when the PR closes without a merge", async () => {
    const project = await linkedProject();

    await pushTo(project, "fix/broken-thing");
    await prOn(project, "fix/broken-thing");
    await prOn(project, "fix/broken-thing", { action: "closed", merged: false });

    const { lane, task } = await onlyLane(project.projectId);
    expect(lane.state).toBe("dropped");
    expect(task.status).toBe("cancelled");
    expect(task.finishedAt).toEqual(expect.any(Number));
  });

  it("takes a cancelled task back to PR open on reopen, clearing when it finished", async () => {
    const project = await linkedProject();

    await prOn(project, "lane/reopen-api");
    await prOn(project, "lane/reopen-api", { action: "closed", merged: false });
    await prOn(project, "lane/reopen-api", { action: "reopened" });

    const { lane, task } = await onlyLane(project.projectId);
    expect(lane.state).toBe("running");
    expect(task).toMatchObject({ status: "pr_open", finishedAt: null });
    expect((await eventsOf(task.id)).at(-1)).toEqual({ kind: "pr_opened", actorRole: "github", note: "reopened" });
  });

  it("leaves a done task done when a push or a late opened delivery arrives after the merge, and stores both as ignored", async () => {
    const project = await linkedProject();
    const [latePush, lateOpened] = [crypto.randomUUID(), crypto.randomUUID()];

    await pushTo(project, "lane/late-api");
    await prOn(project, "lane/late-api");
    await prOn(project, "lane/late-api", { action: "closed", merged: true });
    const pushed = await deliver("push", pushPayload({ fullName: project.fullName, ref: "refs/heads/lane/late-api", after: "e".repeat(40) }), latePush);
    const opened = await deliver("pull_request", pullRequestPayload({ fullName: project.fullName, branch: "lane/late-api" }), lateOpened);

    expect([pushed, opened]).toEqual([
      { outcome: "ignored", reason: "task_done" },
      { outcome: "ignored", reason: "task_done" },
    ]);
    expect(await storedDelivery(latePush)).toEqual({ outcome: "ignored", reason: "task_done" });
    expect(await storedDelivery(lateOpened)).toEqual({ outcome: "ignored", reason: "task_done" });
    const { lane, task } = await onlyLane(project.projectId);
    expect(lane.state).toBe("merged");
    expect(lane.lastWipSha).toBe("b".repeat(40));
    expect(task.status).toBe("done");
    expect((await eventsOf(task.id)).map((event) => event.kind)).toEqual(["created", "pr_opened", "finished"]);
  });

  it("stores a delivery on a cancelled task as ignored, and answers its redelivery as a duplicate", async () => {
    const project = await linkedProject();
    const deliveryId = crypto.randomUUID();
    const payload = pullRequestPayload({ fullName: project.fullName, branch: "lane/given-up-api", number: 8 });

    await prOn(project, "lane/given-up-api");
    await prOn(project, "lane/given-up-api", { action: "closed", merged: false });

    expect(await deliver("pull_request", payload, deliveryId)).toEqual({ outcome: "ignored", reason: "task_cancelled" });
    expect(await deliver("pull_request", payload, deliveryId)).toEqual({ outcome: "duplicate" });
    expect(await storedDelivery(deliveryId)).toEqual({ outcome: "ignored", reason: "task_cancelled" });
    const { task } = await onlyLane(project.projectId);
    expect(task).toMatchObject({ status: "cancelled", prUrl: PR_URL_7(project) });
  });

  it("frees the run lock of a lane its merge closes", async () => {
    const project = await linkedProject();
    await pushTo(project, "lane/locked-api");
    const { lane } = await onlyLane(project.projectId);
    expect(await claimLane(db, ALL, "example-engineer", Date.now(), { laneId: lane.id, model: "example-model", effort: "high" })).toMatchObject({
      outcome: "claimed",
    });

    await prOn(project, "lane/locked-api", { action: "closed", merged: true });

    const [lock] = await db.select({ laneId: runner.laneId }).from(runner);
    expect(lock?.laneId).toBeNull();
  });
});
