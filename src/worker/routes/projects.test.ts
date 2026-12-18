import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { app } from "../app";
import type { OverviewResponse } from "../board/shape-overview";
import type { LanePage, ProjectPage, TaskPage } from "../board/shape-project";
import { apiAs, bodyOf } from "../test/api";
import { connectMcp, issueToken } from "../test/mcp";
import { testEnv } from "../test/test-browser";
import { createTestUser } from "../test/users";

let counter = 0;
function unique(prefix: string) {
  counter += 1;
  return `${prefix}-${counter}`;
}

const CHAT = "https://chat.example.com/room/1";
const SPEC_TEXT = "SPEC-TEXT-THAT-STAYS-OFF-THE-PROJECT-PAGE";

async function idOf(outcome: Promise<{ data: Record<string, unknown> }>) {
  const { id } = (await outcome).data;
  if (typeof id !== "string") throw new Error("the tool did not return an id");
  return id;
}

/** One project with a specced backlog item, a lane on it with one flagged task, and the bots that made them. Slugs are unique, because the test database is shared. */
async function seedProject() {
  const frontDesk = await connectMcp(await issueToken(unique("example-front_desk"), "front_desk"));
  const slug = unique("example-project");
  const projectId = await idOf(frontDesk.call("create_project", { name: `Project ${slug}`, slug }));
  const itemId = await idOf(frontDesk.call("create_backlog_item", { project_id: projectId, title: "Detector hardening", chat_url: CHAT }));
  await frontDesk.call("write_spec", { backlog_item_id: itemId, spec: SPEC_TEXT });
  const coordinator = await connectMcp(await issueToken(unique("example-coordinator"), "coordinator", [slug]));
  const laneId = await idOf(coordinator.call("create_lane", { backlog_item_id: itemId, name: "Merge branches", slug: "lane-a", repo: "example" }));
  const taskId = await idOf(coordinator.call("create_task", { lane_id: laneId, title: "Set the secret", chat_url: CHAT }));
  await coordinator.call("raise_flag", { target: { kind: "task", id: taskId }, reason: "Set the token", chat_url: CHAT });
  return { coordinator, slug, projectId, itemId, laneId, taskId };
}

/** A lane made before lanes had slugs, as an old row would be. */
async function insertLaneWithoutSlug(projectId: string, itemId: string, id: string = crypto.randomUUID()) {
  await env.DB.prepare("INSERT INTO lanes (id, backlog_item_id, project_id, name, created_at) VALUES (?1, ?2, ?3, 'Old lane', ?4)")
    .bind(id, itemId, projectId, 1_700_000_000_000)
    .run();
  return id;
}

/** The seeded project, with a three-item checklist on its task whose second item an engineer ticked while holding the lane. */
async function seedChecklist() {
  const seeded = await seedProject();
  await seeded.coordinator.call("set_checklist", { task_id: seeded.taskId, items: ["Write the test", "Make it pass", "Open the PR"] });
  const engineer = await connectMcp(await issueToken(unique("example-engineer"), "engineer", [seeded.slug]));
  await env.DB.prepare("DELETE FROM runner").run();
  await engineer.call("claim_lane", { lane_id: seeded.laneId, model: "example-model", effort: "high" });
  const { checklist } = (await seeded.coordinator.call("get_task", { task_id: seeded.taskId })).data as { checklist: { id: string }[] };
  const ticked = await engineer.call("tick_item", { task_id: seeded.taskId, item_id: checklist[1]?.id ?? "" });
  expect(ticked.data).toEqual({ outcome: "ticked" });
  return seeded;
}

async function ownerGet(path: string) {
  return apiAs(await createTestUser()).get(path);
}

async function lanePage(projectSlug: string, laneKey: string) {
  const response = await ownerGet(`/api/projects/${projectSlug}/lanes/${laneKey}`);
  expect(response.status).toBe(200);
  return bodyOf<LanePage>(response);
}

describe("GET /api/projects/:project", () => {
  it("answers 401 without a session and to a writer token", async () => {
    const { slug } = await seedProject();
    const token = await issueToken(unique("example-front_desk"), "front_desk");

    const headerSets: Record<string, string>[] = [{}, { Authorization: `Bearer ${token}` }];
    for (const headers of headerSets) {
      expect((await app.request(`https://cairn.test/api/projects/${slug}`, { headers }, testEnv)).status).toBe(401);
    }
  });

  it("gives the owner the project with its features, lanes, repos and what waits on them", async () => {
    const { slug, projectId, itemId, laneId, taskId } = await seedProject();

    const response = await ownerGet(`/api/projects/${slug}`);

    expect(response.status).toBe(200);
    const page = await bodyOf<ProjectPage>(response);
    expect(page.project).toEqual({ id: projectId, name: `Project ${slug}`, slug });
    expect(page.repos).toEqual(["example"]);
    expect(page.counts).toEqual({ queue: 0, spec: 0, inProgress: 1, prOpen: 0 });
    expect(page.features).toEqual([
      {
        id: itemId,
        title: "Detector hardening",
        column: "spec",
        isWaiting: true,
        isDone: false,
        hasStale: false,
        closedLanes: 0,
        lanes: [{ id: laneId, slug: "lane-a", name: "Merge branches", state: "new", isWaiting: true, isStale: false, tasksDone: 0, tasksTotal: 1 }],
      },
    ]);
    expect(page.waiting).toEqual([{ kind: "task", id: taskId, title: "Set the secret", reason: "Set the token", lane: { id: laneId, slug: "lane-a" } }]);
    expect(page.unfiledLanes).toEqual([]);
  });

  it("never sends spec text", async () => {
    const { slug } = await seedProject();

    expect(await (await ownerGet(`/api/projects/${slug}`)).text()).not.toContain(SPEC_TEXT);
  });

  it("answers 404 NOT_FOUND for an unknown project, and to a project id in place of its slug", async () => {
    const { projectId } = await seedProject();

    for (const key of ["no-such-project", projectId]) {
      const response = await ownerGet(`/api/projects/${key}`);
      expect(response.status).toBe(404);
      expect((await bodyOf<{ error: { code: string } }>(response)).error.code).toBe("NOT_FOUND");
    }
  });

  it.each(["post", "put", "patch", "delete"] as const)("answers 404 to %s, because the project page has no write path", async (method) => {
    const { slug } = await seedProject();

    expect((await apiAs(await createTestUser())[method](`/api/projects/${slug}`, {})).status).toBe(404);
  });
});

describe("stale lanes on the project and lane pages", () => {
  async function claimed() {
    const seeded = await seedProject();
    const engineer = await connectMcp(await issueToken(unique("example-engineer"), "engineer", [seeded.slug]));
    await env.DB.prepare("DELETE FROM runner").run();
    await engineer.call("claim_lane", { lane_id: seeded.laneId, model: "example-model", effort: "high" });
    return { ...seeded, engineer };
  }

  async function staleOn(slug: string) {
    const project = await bodyOf<ProjectPage>(await ownerGet(`/api/projects/${slug}`));
    const [feature] = project.features;
    return { feature: feature?.hasStale, lane: feature?.lanes[0]?.isStale, lanePage: (await lanePage(slug, "lane-a")).lane.isStale };
  }

  it("shows a running lane as stale once its lease has run out, and not while the lease is live", async () => {
    const { slug } = await claimed();

    expect(await staleOn(slug)).toEqual({ feature: false, lane: false, lanePage: false });

    await env.DB.prepare("UPDATE runner SET lease_expires_at = 1 WHERE id = 1").run();
    expect(await staleOn(slug)).toEqual({ feature: true, lane: true, lanePage: true });
  });

  it("still shows a claimed run as stale after a later claim on another lane ended it", async () => {
    const { slug } = await claimed();
    await env.DB.prepare("UPDATE runner SET lease_expires_at = 1 WHERE id = 1").run();
    await claimed();

    expect(await staleOn(slug)).toEqual({ feature: true, lane: true, lanePage: true });
  });

  it("shows an idle lane with day-old unpushed commits as stale, and a closed one never", async () => {
    const { slug, laneId, engineer } = await claimed();
    await engineer.call("checkpoint", { lane_id: laneId, commit_sha: "abc1234", notes: "saved", dirty_files: 0, unpushed_commits: 2, end_run: true });

    expect(await staleOn(slug)).toEqual({ feature: false, lane: false, lanePage: false });

    await env.DB.prepare("UPDATE lanes SET last_wip_at = 1 WHERE id = ?1").bind(laneId).run();
    expect(await staleOn(slug)).toEqual({ feature: true, lane: true, lanePage: true });

    await engineer.call("close_lane", { lane_id: laneId, outcome: "dropped", dirty_files: 0, unpushed_commits: 2 });
    await env.DB.prepare("UPDATE lanes SET last_wip_at = 1 WHERE id = ?1").bind(laneId).run();
    expect(await staleOn(slug)).toEqual({ feature: false, lane: false, lanePage: false });
  });
});

describe("GET /api/projects/:project/lanes/:lane", () => {
  it("gives the owner the lane by its slug, with its feature and tasks", async () => {
    const { slug, itemId, laneId, taskId } = await seedProject();

    const page = await lanePage(slug, "lane-a");

    expect(page.project).toEqual({ name: `Project ${slug}`, slug });
    expect(page.feature).toEqual({ id: itemId, title: "Detector hardening" });
    expect(page.lane).toMatchObject({ id: laneId, slug: "lane-a", name: "Merge branches", repo: "example", branch: "lane-a", worktreePath: "~/wt/example/lane-a", isWaiting: true });
    expect(page.tasks).toEqual([
      { id: taskId, title: "Set the secret", status: "in_progress", prUrl: null, isFlagged: true, checklist: { done: 0, total: 0 } },
    ]);
  });

  it("counts each task's checklist, ticked out of all items, and 0 of 0 for a task with none", async () => {
    const { coordinator, slug, laneId, taskId } = await seedChecklist();
    const plainTask = await idOf(coordinator.call("create_task", { lane_id: laneId, title: "No checklist", chat_url: CHAT }));

    const page = await lanePage(slug, "lane-a");

    expect(page.tasks.map((task) => [task.id, task.checklist])).toEqual([
      [taskId, { done: 1, total: 3 }],
      [plainTask, { done: 0, total: 0 }],
    ]);
  });

  it("finds a lane with no slug by its id", async () => {
    const { slug, projectId, itemId } = await seedProject();
    const oldLane = await insertLaneWithoutSlug(projectId, itemId);

    expect((await lanePage(slug, oldLane)).lane).toMatchObject({ id: oldLane, slug: null, name: "Old lane", state: null });
  });

  it("does not find a lane with a slug by its id", async () => {
    const { slug, laneId } = await seedProject();

    expect((await ownerGet(`/api/projects/${slug}/lanes/${laneId}`)).status).toBe(404);
  });

  it("resolves a slug that looks like another lane's id to the lane with that slug", async () => {
    const { coordinator, slug, projectId, itemId } = await seedProject();
    const oldLane = await insertLaneWithoutSlug(projectId, itemId);
    const slugged = await idOf(coordinator.call("create_lane", { backlog_item_id: itemId, name: "Slug lane", slug: oldLane, repo: "example" }));

    expect((await lanePage(slug, oldLane)).lane).toMatchObject({ id: slugged, slug: oldLane, name: "Slug lane" });
  });

  it("answers 404 for a lane of another project, by slug or by id", async () => {
    const projectA = await seedProject();
    const projectB = await seedProject();
    const oldLaneB = await insertLaneWithoutSlug(projectB.projectId, projectB.itemId);
    const otherSlug = unique("lane-b");
    await projectB.coordinator.call("create_lane", { backlog_item_id: projectB.itemId, name: "Only in B", slug: otherSlug, repo: "example" });

    expect((await lanePage(projectB.slug, oldLaneB)).lane.id).toBe(oldLaneB);
    for (const key of [oldLaneB, otherSlug]) {
      const response = await ownerGet(`/api/projects/${projectA.slug}/lanes/${key}`);
      expect(response.status).toBe(404);
      expect((await bodyOf<{ error: { code: string } }>(response)).error.code).toBe("NOT_FOUND");
    }
  });

  it("answers 404 for an unknown lane and for a lane under an unknown project", async () => {
    const { slug } = await seedProject();

    expect((await ownerGet(`/api/projects/${slug}/lanes/no-such-lane`)).status).toBe(404);
    expect((await ownerGet("/api/projects/no-such-project/lanes/lane-a")).status).toBe(404);
  });

  it("answers 401 without a session", async () => {
    const { slug } = await seedProject();

    expect((await app.request(`https://cairn.test/api/projects/${slug}/lanes/lane-a`, {}, testEnv)).status).toBe(401);
  });
});

describe("GET /api/projects/:project/lanes/:lane/tasks/:task", () => {
  const PR = "https://git.example.com/example/repo/pull/1";

  async function taskPage(projectSlug: string, laneKey: string, taskId: string) {
    const response = await ownerGet(`/api/projects/${projectSlug}/lanes/${laneKey}/tasks/${taskId}`);
    expect(response.status).toBe(200);
    return bodyOf<TaskPage>(response);
  }

  async function expectNotFound(path: string) {
    const response = await ownerGet(path);
    expect(response.status).toBe(404);
    expect((await bodyOf<{ error: { code: string } }>(response)).error.code).toBe("NOT_FOUND");
  }

  it("gives the owner the task with its description, lane, feature and timeline", async () => {
    const { coordinator, slug, projectId, itemId, laneId, taskId } = await seedProject();
    await coordinator.call("update_task", { task_id: taskId, description: "Use the staging key" });
    await coordinator.call("open_pr", { task_id: taskId, pr_url: PR });

    const page = await taskPage(slug, "lane-a", taskId);

    expect(page).toMatchObject({
      project: { id: projectId, name: `Project ${slug}`, slug },
      feature: { id: itemId, title: "Detector hardening" },
      lane: { id: laneId, slug: "lane-a", name: "Merge branches" },
      repo: "example",
      task: {
        id: taskId,
        title: "Set the secret",
        status: "pr_open",
        description: "Use the staging key",
        prUrl: PR,
        chatUrl: CHAT,
        isFlagged: true,
        flag: { reason: "Set the token", raisedAt: expect.any(Number) },
        createdAt: expect.any(Number),
        finishedAt: null,
      },
    });
    expect(page.timeline.map((entry) => entry.kind).sort()).toEqual(["created", "flag_raised", "pr_opened", "updated"]);
  });

  it("names the writer of each event, and GitHub for a move the webhook made", async () => {
    const { slug, taskId } = await seedProject();
    await env.DB.prepare("INSERT INTO task_events (id, task_id, kind, at, actor_role) VALUES (?1, ?2, 'pr_opened', ?3, 'github')")
      .bind(crypto.randomUUID(), taskId, Date.now() + 60_000)
      .run();

    const { timeline } = await taskPage(slug, "lane-a", taskId);

    expect(timeline.map((entry) => [entry.kind, entry.actorRole])).toEqual([
      ["created", "coordinator"],
      ["flag_raised", null],
      ["pr_opened", "github"],
    ]);
  });

  it("gives the owner the checklist in order with tick times, and its events on the timeline", async () => {
    const { slug, taskId } = await seedChecklist();

    const page = await taskPage(slug, "lane-a", taskId);

    expect(page.checklist).toEqual([
      { id: expect.any(String), text: "Write the test", doneAt: null },
      { id: expect.any(String), text: "Make it pass", doneAt: expect.any(Number) },
      { id: expect.any(String), text: "Open the PR", doneAt: null },
    ]);
    expect(page.timeline.map((entry) => entry.kind).sort()).toEqual(["checklist_set", "checklist_ticked", "created", "flag_raised"]);
  });

  it("still shows when a task made before events existed was created", async () => {
    const { coordinator, slug, projectId, itemId } = await seedProject();
    const oldLane = await insertLaneWithoutSlug(projectId, itemId);
    const oldTask = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO tasks (id, lane_id, project_id, title, status, chat_url, moved_at, created_at) VALUES (?1, ?2, ?3, 'Old task', 'in_progress', ?4, ?5, ?5)",
    )
      .bind(oldTask, oldLane, projectId, CHAT, 1_700_000_000_000)
      .run();
    await coordinator.call("open_pr", { task_id: oldTask, pr_url: PR });

    const page = await taskPage(slug, oldLane, oldTask);

    expect(page.task).toMatchObject({ id: oldTask, description: null, status: "pr_open" });
    expect(page.checklist).toEqual([]);
    expect(page.timeline).toEqual([
      { kind: "created", at: 1_700_000_000_000, actorRole: null },
      { kind: "pr_opened", at: expect.any(Number), actorRole: "coordinator" },
    ]);
  });

  it("answers 404 for a task of another lane of the same project", async () => {
    const { coordinator, slug, itemId } = await seedProject();
    const otherLane = await idOf(coordinator.call("create_lane", { backlog_item_id: itemId, name: "Other", slug: "lane-b", repo: "example" }));
    const otherTask = await idOf(coordinator.call("create_task", { lane_id: otherLane, title: "Elsewhere", chat_url: CHAT }));

    expect((await taskPage(slug, "lane-b", otherTask)).task.id).toBe(otherTask);
    await expectNotFound(`/api/projects/${slug}/lanes/lane-a/tasks/${otherTask}`);
  });

  it("answers 404 for a task of another project, even under a lane with the same slug", async () => {
    const projectA = await seedProject();
    const projectB = await seedProject();

    await expectNotFound(`/api/projects/${projectA.slug}/lanes/lane-a/tasks/${projectB.taskId}`);
  });

  it("answers 404 for an unknown task, lane or project", async () => {
    const { slug, taskId } = await seedProject();

    await expectNotFound(`/api/projects/${slug}/lanes/lane-a/tasks/no-such-task`);
    await expectNotFound(`/api/projects/${slug}/lanes/no-such-lane/tasks/${taskId}`);
    await expectNotFound(`/api/projects/no-such-project/lanes/lane-a/tasks/${taskId}`);
  });

  it("answers 401 without a session", async () => {
    const { slug, taskId } = await seedProject();

    expect((await app.request(`https://cairn.test/api/projects/${slug}/lanes/lane-a/tasks/${taskId}`, {}, testEnv)).status).toBe(401);
  });
});

describe("PUT /api/projects/:project/repo", () => {
  const repoPath = (slug: string) => `/api/projects/${slug}/repo`;
  const uniqueRepo = () => `example-org/${unique("repo")}`;

  async function storedRepo(projectId: string) {
    return (await env.DB.prepare("SELECT repo FROM projects WHERE id = ?1").bind(projectId).first<{ repo: string | null }>())?.repo;
  }

  async function errorOf(response: Response) {
    return { status: response.status, code: (await bodyOf<{ error: { code: string } }>(response)).error.code };
  }

  it("links the repo in lowercase, answers the project, and leaves the lanes' repos as they were", async () => {
    const { slug, projectId, laneId } = await seedProject();
    const repo = uniqueRepo();

    const response = await apiAs(await createTestUser()).put(repoPath(slug), { repo: `  ${repo.toUpperCase()} ` });

    expect(response.status).toBe(200);
    expect(await bodyOf(response)).toEqual({ id: projectId, name: `Project ${slug}`, slug, repo });
    expect(await storedRepo(projectId)).toBe(repo);
    expect(await env.DB.prepare("SELECT repo FROM lanes WHERE id = ?1").bind(laneId).first()).toEqual({ repo: "example" });
  });

  it("shows the linked repo on the project page and the overview in place of the lanes' repos, and theirs again once cleared", async () => {
    const { slug } = await seedProject();
    const api = apiAs(await createTestUser());
    const repo = uniqueRepo();
    const shown = async () => {
      const page = await bodyOf<ProjectPage>(await api.get(`/api/projects/${slug}`));
      const overview = await bodyOf<OverviewResponse>(await api.get("/api/overview"));
      return { page: page.repos, overview: overview.projects.find((project) => project.slug === slug)?.repos };
    };

    await api.put(repoPath(slug), { repo });
    expect(await shown()).toEqual({ page: [repo], overview: [repo] });

    await api.put(repoPath(slug), { repo: null });
    expect(await shown()).toEqual({ page: ["example"], overview: ["example"] });
  });

  it("changes the repo, and setting the same one again is not a conflict", async () => {
    const { slug, projectId } = await seedProject();
    const api = apiAs(await createTestUser());
    await api.put(repoPath(slug), { repo: uniqueRepo() });
    const next = uniqueRepo();

    expect((await api.put(repoPath(slug), { repo: next })).status).toBe(200);
    expect((await api.put(repoPath(slug), { repo: next })).status).toBe(200);
    expect(await storedRepo(projectId)).toBe(next);
  });

  it.each([
    ["null", null],
    ["a blank text", "   "],
  ])("clears the repo with %s", async (_case, repo) => {
    const { slug, projectId } = await seedProject();
    const api = apiAs(await createTestUser());
    await api.put(repoPath(slug), { repo: uniqueRepo() });

    const response = await api.put(repoPath(slug), { repo });

    expect(response.status).toBe(200);
    expect((await bodyOf<{ repo: string | null }>(response)).repo).toBeNull();
    expect(await storedRepo(projectId)).toBeNull();
  });

  it("answers 409 CONFLICT when another project has the repo, in any case, and changes neither project", async () => {
    const holder = await seedProject();
    const other = await seedProject();
    const api = apiAs(await createTestUser());
    const repo = uniqueRepo();
    await api.put(repoPath(holder.slug), { repo });
    const before = uniqueRepo();
    await api.put(repoPath(other.slug), { repo: before });

    expect(await errorOf(await api.put(repoPath(other.slug), { repo: repo.toUpperCase() }))).toEqual({ status: 409, code: "CONFLICT" });
    expect(await storedRepo(holder.projectId)).toBe(repo);
    expect(await storedRepo(other.projectId)).toBe(before);
  });

  it.each([
    ["no owner", { repo: "just-a-name" }],
    ["a path", { repo: "owner/name/extra" }],
    ["a dot name", { repo: "owner/.." }],
    ["a space", { repo: "own er/name" }],
    ["no repo field", {}],
    ["a number", { repo: 42 }],
  ])("answers 400 VALIDATION_ERROR for %s and keeps the repo", async (_case, body) => {
    const { slug, projectId } = await seedProject();
    const api = apiAs(await createTestUser());
    const repo = uniqueRepo();
    await api.put(repoPath(slug), { repo });

    expect(await errorOf(await api.put(repoPath(slug), body))).toEqual({ status: 400, code: "VALIDATION_ERROR" });
    expect(await storedRepo(projectId)).toBe(repo);
  });

  it("answers 404 NOT_FOUND for an unknown project, and to a project id in place of its slug", async () => {
    const { projectId } = await seedProject();
    const api = apiAs(await createTestUser());

    for (const key of ["no-such-project", projectId]) {
      expect(await errorOf(await api.put(repoPath(key), { repo: uniqueRepo() }))).toEqual({ status: 404, code: "NOT_FOUND" });
    }
    expect(await storedRepo(projectId)).toBeNull();
  });

  it("answers 401 without a session and to a writer token, and changes nothing", async () => {
    const { slug, projectId } = await seedProject();
    const token = await issueToken(unique("example-front_desk"), "front_desk");

    const headerSets: Record<string, string>[] = [{}, { Authorization: `Bearer ${token}` }];
    for (const headers of headerSets) {
      const response = await app.request(
        `https://cairn.test${repoPath(slug)}`,
        { method: "PUT", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ repo: uniqueRepo() }) },
        testEnv,
      );
      expect(response.status).toBe(401);
    }
    expect(await storedRepo(projectId)).toBeNull();
  });
});
