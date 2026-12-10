import { describe, expect, it } from "vitest";
import { app } from "../app";
import type { Board } from "../board/shape-board";
import { apiAs, bodyOf } from "../test/api";
import { connectMcp, issueToken } from "../test/mcp";
import { testEnv } from "../test/test-browser";
import { createTestUser, emailOf, sessionCookieOf } from "../test/users";

let counter = 0;
function unique(prefix: string) {
  counter += 1;
  return `${prefix}-${counter}`;
}

const CHAT = "https://chat.example.com/room/1";
const SPEC_TEXT = "SPEC-TEXT-THAT-STAYS-OFF-THE-BOARD";

async function bot(role: "front_desk" | "ba" | "coordinator", projectSlugs: string[] = []) {
  return connectMcp(await issueToken(unique(`example-${role}`), role, projectSlugs));
}

async function idOf(outcome: Promise<{ data: Record<string, unknown> }>) {
  const { id } = (await outcome).data;
  if (typeof id !== "string") throw new Error("the tool did not return an id");
  return id;
}

/** One project with a queued item, a spec item (with spec text), and a lane with a task. Names are unique, because the test database is shared. */
async function seedProject() {
  const frontDesk = await bot("front_desk");
  const slug = unique("example-board");
  const name = `Board ${slug}`;
  const projectId = await idOf(frontDesk.call("create_project", { name, slug }));
  const queued = await idOf(frontDesk.call("create_backlog_item", { project_id: projectId, title: "Queued idea", chat_url: CHAT }));
  const specced = await idOf(frontDesk.call("create_backlog_item", { project_id: projectId, title: "Specced idea", chat_url: CHAT }));
  await (await bot("ba")).call("write_spec", { backlog_item_id: specced, spec: SPEC_TEXT });
  const worked = await idOf(frontDesk.call("create_backlog_item", { project_id: projectId, title: "Worked idea", chat_url: CHAT }));
  const coordinator = await bot("coordinator", [slug]);
  const laneId = await idOf(coordinator.call("create_lane", { backlog_item_id: worked, name: "api", slug: "api", repo: "example" }));
  const taskId = await idOf(coordinator.call("create_task", { lane_id: laneId, title: "Build it", chat_url: CHAT }));
  return { frontDesk, coordinator, slug, projectId, name, queued, specced, laneId, taskId };
}

async function ownerBoard() {
  const response = await apiAs(await createTestUser()).get("/api/board");
  expect(response.status).toBe(200);
  return bodyOf<Board>(response);
}

function boardRequest(headers: Record<string, string>, bindings: Env = testEnv, method = "GET") {
  return app.request("https://cairn.test/api/board", { method, headers }, bindings);
}

describe("GET /api/board", () => {
  it("answers 401 without a session", async () => {
    expect((await boardRequest({})).status).toBe(401);
  });

  it.each(["front_desk", "ba", "coordinator"] as const)("answers 401 to a valid %s writer token", async (role) => {
    const token = await issueToken(unique(`example-${role}`), role);

    expect((await boardRequest({ Authorization: `Bearer ${token}` })).status).toBe(401);
  });

  it("answers 401 to a session whose email is no longer the owner's", async () => {
    const userId = await createTestUser();

    const cookie = { Cookie: sessionCookieOf(userId) };

    expect((await boardRequest(cookie, { ...testEnv, OWNER_EMAIL: emailOf(userId) })).status).toBe(200);
    expect((await boardRequest(cookie, { ...testEnv, OWNER_EMAIL: "someone-else@example.com" })).status).toBe(401);
  });

  it("gives the owner every project with its cards in the right places", async () => {
    const { projectId, name, queued, specced, taskId } = await seedProject();

    const board = await ownerBoard();

    const project = board.projects.find((entry) => entry.id === projectId);
    expect(project?.name).toBe(name);
    expect(project?.queue.map((card) => card.id)).toEqual([queued]);
    expect(project?.spec.map((card) => card.id)).toEqual([specced]);
    expect(project?.inProgress).toMatchObject([{ id: taskId, backlogTitle: "Worked idea", laneName: "api" }]);
  });

  it("shows where each in-progress lane lives and when it last checkpointed", async () => {
    const { projectId, slug, laneId, taskId } = await seedProject();
    const inProgress = async () => (await ownerBoard()).projects.find((entry) => entry.id === projectId)?.inProgress;

    expect(await inProgress()).toMatchObject([{ id: taskId, worktreePath: "~/wt/example/api", checkpointAt: null }]);

    const engineer = await connectMcp(await issueToken(unique("example-engineer"), "engineer", [slug]));
    await engineer.call("checkpoint", { lane_id: laneId, commit_sha: "abc1234", notes: "Saved work", dirty_files: 0, unpushed_commits: 0 });

    const [card] = (await inProgress()) ?? [];
    expect(card?.checkpointAt).toEqual(expect.any(Number));
  });

  it("shows flagged cards and finished tasks", async () => {
    const { frontDesk, coordinator, queued, taskId } = await seedProject();
    await frontDesk.call("raise_flag", { target: { kind: "backlog_item", id: queued }, reason: "Pick a colour", chat_url: CHAT });
    await coordinator.call("finish_task", { task_id: taskId });

    const board = await ownerBoard();

    expect(board.flagged.find((card) => card.id === queued)).toMatchObject({ kind: "backlog_item", reason: "Pick a colour", status: "queue" });
    expect(board.done.find((entry) => entry.id === taskId)).toMatchObject({ status: "done", laneName: "api", backlogTitle: "Worked idea" });
  });

  it("never sends spec text", async () => {
    const { projectId, specced } = await seedProject();

    const response = await apiAs(await createTestUser()).get("/api/board");
    const text = await response.text();

    expect(text).not.toContain(SPEC_TEXT);
    const board: Board = JSON.parse(text);
    const card = board.projects.find((entry) => entry.id === projectId)?.spec.find((entry) => entry.id === specced);
    expect(Object.keys(card ?? {}).sort()).toEqual(["chatUrl", "id", "isFlagged", "title"]);
  });

  it.each(["post", "put", "patch", "delete"] as const)("answers 404 to %s, because the board has no write path", async (method) => {
    const response = await apiAs(await createTestUser())[method]("/api/board", {});

    expect(response.status).toBe(404);
  });
});
