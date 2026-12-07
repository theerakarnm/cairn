import { env } from "cloudflare:test";
import { v7 as uuidv7 } from "uuid";
import { describe, expect, it } from "vitest";
import { app } from "../app";
import type { Board } from "../board/shape-board";
import { type ItemDetail, readItemDetail, readTaskDetail, type TaskDetail } from "../db/card-detail";
import { createDb } from "../db/client";
import type { Scope } from "../db/scope";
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
const FLAG_CHAT = "https://chat.example.com/desk/1";
const PR_URL = "https://github.com/example/repo/pull/7";
const SPEC_TEXT = "SPEC-TEXT-THAT-STAYS-OFF-THE-BOARD";
const NEIGHBOUR_SPEC = "NEIGHBOUR-SPEC-THAT-MUST-NOT-LEAK";
const WORKED_SPEC = "WORKED-SPEC-KEPT-ON-THE-TASK-PAGE";

async function bot(role: "front_desk" | "ba" | "coordinator", projectSlugs: string[] = []) {
  return connectMcp(await issueToken(unique(`example-detail-${role}`), role, projectSlugs));
}

async function idOf(outcome: Promise<{ data: Record<string, unknown> }>) {
  const { id } = (await outcome).data;
  if (typeof id !== "string") throw new Error("the tool did not return an id");
  return id;
}

/** One project with a queued item, two specced items, and a specced item that has lanes and a task. Names are unique, because the test database is shared. */
async function seedProject() {
  const frontDesk = await bot("front_desk");
  const ba = await bot("ba");
  const slug = unique("example-detail");
  const projectName = `Detail ${slug}`;
  const projectId = await idOf(frontDesk.call("create_project", { name: projectName, slug }));
  const queued = await idOf(frontDesk.call("create_backlog_item", { project_id: projectId, title: "Queued idea", chat_url: CHAT }));
  const specced = await idOf(frontDesk.call("create_backlog_item", { project_id: projectId, title: "Specced idea", chat_url: CHAT }));
  await ba.call("write_spec", { backlog_item_id: specced, spec: SPEC_TEXT });
  const neighbour = await idOf(frontDesk.call("create_backlog_item", { project_id: projectId, title: "Neighbour idea", chat_url: CHAT }));
  await ba.call("write_spec", { backlog_item_id: neighbour, spec: NEIGHBOUR_SPEC });
  const worked = await idOf(frontDesk.call("create_backlog_item", { project_id: projectId, title: "Worked idea", chat_url: CHAT }));
  await ba.call("write_spec", { backlog_item_id: worked, spec: WORKED_SPEC });
  const coordinator = await bot("coordinator", [slug]);
  // Created out of order on purpose: the detail sorts lane names by name.
  await idOf(coordinator.call("create_lane", { backlog_item_id: worked, name: "ui" }));
  const laneId = await idOf(coordinator.call("create_lane", { backlog_item_id: worked, name: "api" }));
  const taskId = await idOf(coordinator.call("create_task", { lane_id: laneId, title: "Build it", chat_url: CHAT }));
  return { frontDesk, ba, coordinator, projectId, projectName, slug, queued, specced, neighbour, worked, taskId };
}

async function signedOutGet(path: string) {
  return app.request(`https://cairn.test${path}`, {}, testEnv);
}

/** A coordinator scope bound to the given projects, read back from the token the test issued. */
async function issueBoundScope(name: string, projectSlugs: string[]): Promise<Scope> {
  await issueToken(name, "coordinator", projectSlugs);
  const { results } = await env.DB.prepare("SELECT id FROM writer_tokens WHERE name = ?").bind(name).all<{ id: string }>();
  const tokenId = results[0]?.id;
  if (!tokenId) throw new Error("the token was not stored");
  return { kind: "bound", tokenId };
}

describe("card detail access", () => {
  it("answers 401 without a session, for an item and for a task", async () => {
    expect((await signedOutGet(`/api/items/${uuidv7()}`)).status).toBe(401);
    expect((await signedOutGet(`/api/tasks/${uuidv7()}`)).status).toBe(401);
  });

  it("answers 404 to every non-GET method", async () => {
    const { queued, taskId } = await seedProject();
    const user = await createTestUser();

    for (const method of ["post", "put", "patch", "delete"] as const) {
      expect((await apiAs(user)[method](`/api/items/${queued}`, {})).status).toBe(404);
      expect((await apiAs(user)[method](`/api/tasks/${taskId}`, {})).status).toBe(404);
    }
  });
});

describe("GET /api/items/:id", () => {
  it("returns exactly the asked item, with its spec and never a neighbour's", async () => {
    const { specced, queued, projectName } = await seedProject();
    const user = await createTestUser();

    const response = await apiAs(user).get(`/api/items/${specced}`);
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).not.toContain(NEIGHBOUR_SPEC);
    const detail: ItemDetail = JSON.parse(text);
    expect(detail).toMatchObject({
      id: specced,
      projectName,
      title: "Specced idea",
      column: "spec",
      spec: SPEC_TEXT,
      chatUrl: CHAT,
      flag: null,
      laneNames: [],
      createdAt: expect.any(Number),
      movedAt: expect.any(Number),
    });
    expect(Object.keys(detail).sort()).toEqual(["chatUrl", "column", "createdAt", "flag", "id", "laneNames", "movedAt", "projectName", "spec", "title"]);

    const queuedDetail = await bodyOf<ItemDetail>(await apiAs(user).get(`/api/items/${queued}`));
    expect(queuedDetail).toMatchObject({ id: queued, title: "Queued idea", column: "queue", spec: null, laneNames: [] });
  });

  it("keeps an item readable after it leaves the columns for its lanes, with its lane names sorted", async () => {
    const { worked } = await seedProject();

    const detail = await bodyOf<ItemDetail>(await apiAs(await createTestUser()).get(`/api/items/${worked}`));

    expect(detail).toMatchObject({ id: worked, column: "spec", spec: WORKED_SPEC, laneNames: ["api", "ui"] });
  });

  it("returns the flag of a flagged item", async () => {
    const { frontDesk, queued } = await seedProject();
    await frontDesk.call("raise_flag", { target: { kind: "backlog_item", id: queued }, reason: "Pick a colour", chat_url: FLAG_CHAT });

    const detail = await bodyOf<ItemDetail>(await apiAs(await createTestUser()).get(`/api/items/${queued}`));

    expect(detail.flag).toEqual({ reason: "Pick a colour", chatUrl: FLAG_CHAT });
  });

  it("returns a spec with HTML-like characters verbatim", async () => {
    const { frontDesk, ba, projectId } = await seedProject();
    const itemId = await idOf(frontDesk.call("create_backlog_item", { project_id: projectId, title: "Markup idea", chat_url: CHAT }));
    const spec = '<script>alert("x")</script> & <b>bold</b>';
    await ba.call("write_spec", { backlog_item_id: itemId, spec });

    const detail = await bodyOf<ItemDetail>(await apiAs(await createTestUser()).get(`/api/items/${itemId}`));

    expect(detail.spec).toBe(spec);
  });

  it("answers the same 404 for an unknown, a malformed, or the other kind's id", async () => {
    const { queued, taskId } = await seedProject();
    const user = await createTestUser();
    const paths = [
      `/api/items/${uuidv7()}`,
      "/api/items/not-a-uuid",
      // A version 4 uuid has the wrong shape for an id the board wrote.
      "/api/items/019a8c3e-1f2a-4b3c-8d4e-5f6a7b8c9d0e",
      `/api/items/${taskId}`,
      `/api/tasks/${uuidv7()}`,
      "/api/tasks/not-a-uuid",
      `/api/tasks/${queued}`,
    ];

    const bodies: string[] = [];
    for (const path of paths) {
      const response = await apiAs(user).get(path);
      expect(response.status).toBe(404);
      bodies.push(await response.text());
    }

    const [body] = bodies;
    expect(new Set(bodies).size).toBe(1);
    expect(JSON.parse(body as string)).toEqual({ error: { code: "NOT_FOUND", message: expect.stringMatching(/[\u0E00-\u0E7F]/) } });
  });
});

describe("GET /api/tasks/:id", () => {
  it("returns the lane, the parent title and spec, a PR only when stored, and the finish time", async () => {
    const { coordinator, worked, taskId } = await seedProject();
    const user = await createTestUser();

    const before = await bodyOf<TaskDetail>(await apiAs(user).get(`/api/tasks/${taskId}`));
    expect(before).toMatchObject({
      id: taskId,
      title: "Build it",
      status: "in_progress",
      laneName: "api",
      parent: { id: worked, title: "Worked idea", spec: WORKED_SPEC },
      chatUrl: CHAT,
      prUrl: null,
      flag: null,
      finishedAt: null,
      createdAt: expect.any(Number),
      movedAt: expect.any(Number),
    });

    await coordinator.call("open_pr", { task_id: taskId, pr_url: PR_URL });
    const withPr = await bodyOf<TaskDetail>(await apiAs(user).get(`/api/tasks/${taskId}`));
    expect(withPr).toMatchObject({ status: "pr_open", prUrl: PR_URL });

    await coordinator.call("finish_task", { task_id: taskId });
    const finished = await bodyOf<TaskDetail>(await apiAs(user).get(`/api/tasks/${taskId}`));
    expect(finished.status).toBe("done");
    expect(finished.finishedAt).toEqual(expect.any(Number));
    expect(finished.finishedAt).toBeGreaterThanOrEqual(before.createdAt);
  });

  it("answers 404 for an unknown task", async () => {
    expect((await apiAs(await createTestUser()).get(`/api/tasks/${uuidv7()}`)).status).toBe(404);
  });
});

describe("the board list after card detail exists", () => {
  it("still sends no spec text", async () => {
    const { specced } = await seedProject();

    const response = await apiAs(await createTestUser()).get("/api/board");
    const text = await response.text();

    for (const spec of [SPEC_TEXT, NEIGHBOUR_SPEC, WORKED_SPEC]) expect(text).not.toContain(spec);
    const board: Board = JSON.parse(text);
    const card = board.projects.flatMap((project) => project.spec).find((entry) => entry.id === specced);
    expect(card && Object.keys(card).sort()).toEqual(["chatUrl", "id", "isFlagged", "title"]);
  });
});

describe("detail reads respect the project scope", () => {
  it("returns no item or task from a project the scope does not bind", async () => {
    const { frontDesk, queued, taskId } = await seedProject();
    const otherSlug = unique("example-detail-elsewhere");
    await frontDesk.call("create_project", { name: `Elsewhere ${otherSlug}`, slug: otherSlug });
    const elsewhere = await issueBoundScope(unique("example-detail-bound-elsewhere"), [otherSlug]);
    const db = createDb(env.DB);

    expect(await readItemDetail(db, elsewhere, queued)).toBeNull();
    expect(await readTaskDetail(db, elsewhere, taskId)).toBeNull();
  });

  it("returns the item and task when the scope binds their project", async () => {
    const { queued, taskId, slug } = await seedProject();
    const own = await issueBoundScope(unique("example-detail-bound-own"), [slug]);
    const db = createDb(env.DB);

    expect(await readItemDetail(db, own, queued)).toMatchObject({ id: queued });
    expect(await readTaskDetail(db, own, taskId)).toMatchObject({ id: taskId, laneName: "api" });
  });
});
