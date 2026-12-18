import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { app } from "../app";
import type { OverviewResponse } from "../board/shape-overview";
import { apiAs } from "../test/api";
import { connectMcp, issueToken } from "../test/mcp";
import { testEnv } from "../test/test-browser";
import { createTestUser } from "../test/users";

let counter = 0;
function unique(prefix: string) {
  counter += 1;
  return `${prefix}-${counter}`;
}

const CHAT = "https://chat.example.com/room/1";
const SPEC_TEXT = "SPEC-TEXT-THAT-STAYS-OFF-THE-OVERVIEW";
const NOTES = "NOTES-THAT-STAY-OFF-THE-OVERVIEW";

async function idOf(outcome: Promise<{ data: Record<string, unknown> }>) {
  const { id } = (await outcome).data;
  if (typeof id !== "string") throw new Error("the tool did not return an id");
  return id;
}

/** One project with a specced item, a lane an engineer is running, and a flagged task on it. */
async function seedProject() {
  const frontDesk = await connectMcp(await issueToken(unique("example-front_desk"), "front_desk"));
  const slug = unique("example-overview");
  const projectId = await idOf(frontDesk.call("create_project", { name: `Overview ${slug}`, slug }));
  const itemId = await idOf(frontDesk.call("create_backlog_item", { project_id: projectId, title: "Example feature", chat_url: CHAT }));
  await frontDesk.call("write_spec", { backlog_item_id: itemId, spec: SPEC_TEXT });
  const queued = await idOf(frontDesk.call("create_backlog_item", { project_id: projectId, title: "Queued idea", chat_url: CHAT }));
  const coordinator = await connectMcp(await issueToken(unique("example-coordinator"), "coordinator", [slug]));
  const laneId = await idOf(coordinator.call("create_lane", { backlog_item_id: itemId, name: "Example lane", slug: "lane-a", repo: "example" }));
  const taskId = await idOf(coordinator.call("create_task", { lane_id: laneId, title: "Example task", chat_url: CHAT }));
  await coordinator.call("raise_flag", { target: { kind: "task", id: taskId }, reason: "Pick one", chat_url: CHAT });
  const engineer = await connectMcp(await issueToken(unique("example-engineer"), "engineer", [slug]));
  await env.DB.prepare("DELETE FROM runner").run();
  await engineer.call("claim_lane", { lane_id: laneId, model: "example-model", effort: "high" });
  await engineer.call("checkpoint", { lane_id: laneId, commit_sha: "abc1234", notes: NOTES, dirty_files: 0, unpushed_commits: 0 });
  return { slug, queued, laneId, taskId };
}

function overviewRequest(headers: Record<string, string>) {
  return app.request("https://cairn.test/api/overview", { method: "GET", headers }, testEnv);
}

describe("GET /api/overview", () => {
  it("answers 401 without a session", async () => {
    await seedProject();

    expect((await overviewRequest({})).status).toBe(401);
  });

  it.each(["front_desk", "ba", "coordinator", "engineer"])("answers 401 to a valid %s token", async (role) => {
    const token = await issueToken(unique(`example-${role}`), role);

    expect((await overviewRequest({ Authorization: `Bearer ${token}` })).status).toBe(401);
  });

  it("gives the owner every project with its items, the flags and the running lane, never spec text or notes", async () => {
    const { slug, queued, laneId, taskId } = await seedProject();

    const response = await apiAs(await createTestUser()).get("/api/overview");

    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).not.toContain(SPEC_TEXT);
    expect(text).not.toContain(NOTES);
    const page: OverviewResponse = JSON.parse(text);
    expect(Object.keys(page).sort()).toEqual(["doneRecent", "doneToday", "now", "paused", "projects", "running", "waiting"]);
    expect(page.projects.find((entry) => entry.slug === slug)).toMatchObject({
      name: `Overview ${slug}`,
      repos: ["example"],
      counts: { queue: 1, spec: 0, doing: 1, pr: 0 },
      items: {
        queue: [{ id: queued, kind: "backlog_item", title: "Queued idea", isFlagged: false, isStale: false, path: `/p/${slug}` }],
        spec: [],
        doing: [{ id: taskId, kind: "task", title: "Example task", isFlagged: true, isStale: false, path: `/p/${slug}/l/lane-a/t/${taskId}` }],
        pr: [],
      },
      flagCount: 1,
      hasPaused: false,
      hasStale: false,
      isRunning: true,
      hasOpenPr: false,
      path: `/p/${slug}`,
    });
    expect(page.waiting.find((entry) => entry.id === taskId)).toMatchObject({ kind: "task", reason: "Pick one", projectSlug: slug, laneName: "Example lane" });
    expect(page.running).toMatchObject({ laneId, projectSlug: slug, model: "example-model", attempt: 1, startedAt: expect.any(Number) });
  });

  it.each(["post", "put", "patch", "delete"] as const)("answers 404 to %s, because the overview has no write path", async (method) => {
    const response = await apiAs(await createTestUser())[method]("/api/overview", {});

    expect(response.status).toBe(404);
  });
});
