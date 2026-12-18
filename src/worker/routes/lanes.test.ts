import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { app } from "../app";
import { bangkokDayBounds } from "../board/bangkok-day";
import type { LanesPage } from "../board/shape-lanes";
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
const NOTE_FIRST = "NOTE-FIRST-LINE-example";
const NOTE_SECOND = "NOTE-SECOND-LINE-example";

async function idOf(outcome: Promise<{ data: Record<string, unknown> }>) {
  const { id } = (await outcome).data;
  if (typeof id !== "string") throw new Error("the tool did not return an id");
  return id;
}

async function seedClaimedLane() {
  const frontDesk = await connectMcp(await issueToken(unique("example-front_desk"), "front_desk"));
  const slug = unique("example-lanes");
  const projectId = await idOf(frontDesk.call("create_project", { name: `Lanes ${slug}`, slug }));
  const itemId = await idOf(frontDesk.call("create_backlog_item", { project_id: projectId, title: "Paused idea", chat_url: CHAT }));
  const coordinator = await connectMcp(await issueToken(unique("example-coordinator"), "coordinator", [slug]));
  const laneId = await idOf(coordinator.call("create_lane", { backlog_item_id: itemId, name: "api", slug: "api", repo: "example" }));
  const engineer = await connectMcp(await issueToken(unique("example-engineer"), "engineer", [slug]));
  await engineer.call("claim_lane", { lane_id: laneId, model: "example-model", effort: "high" });
  return { engineer, laneId, projectName: `Lanes ${slug}` };
}

/** A lane paused without a resume time, so the shared run lock stays free for other tests. */
async function seedPausedLane() {
  const { engineer, laneId, projectName } = await seedClaimedLane();
  await engineer.call("pause_for_limit", { lane_id: laneId, commit_sha: "abc1234", notes: `${NOTE_FIRST}\n${NOTE_SECOND}`, dirty_files: 1, unpushed_commits: 2 });
  return { laneId, projectName };
}

function lanesRequest(headers: Record<string, string>) {
  return app.request("https://cairn.test/api/lanes", { method: "GET", headers }, testEnv);
}

describe("GET /api/lanes", () => {
  it("answers 401 without a session, and never sends the notes", async () => {
    await seedPausedLane();

    const response = await lanesRequest({});

    expect(response.status).toBe(401);
    expect(await response.text()).not.toContain(NOTE_FIRST);
  });

  it("answers 401 to a valid writer token", async () => {
    const token = await issueToken(unique("example-engineer"), "engineer");

    expect((await lanesRequest({ Authorization: `Bearer ${token}` })).status).toBe(401);
  });

  it("gives the owner the four parts, with the first note line of a paused lane and no more", async () => {
    const { laneId, projectName } = await seedPausedLane();

    const response = await apiAs(await createTestUser()).get("/api/lanes");

    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).not.toContain(NOTE_SECOND);
    const page: LanesPage = JSON.parse(text);
    expect(Object.keys(page).sort()).toEqual(["banner", "deletable", "paused", "runLog", "stale"]);
    expect(page.paused.find((entry) => entry.laneId === laneId)).toMatchObject({ laneName: "api", projectName, repo: "example", firstNoteLine: NOTE_FIRST, resumeAfter: null });
    expect(page.stale.map((entry) => entry.laneId)).not.toContain(laneId);
  });

  it("lists a merged, clean lane as deletable until its worktree is recorded as deleted", async () => {
    const { engineer, laneId } = await seedClaimedLane();
    await engineer.call("checkpoint", { lane_id: laneId, commit_sha: "abc1234", notes: "clean", dirty_files: 0, unpushed_commits: 0, end_run: true });
    await engineer.call("close_lane", { lane_id: laneId, outcome: "merged", dirty_files: 0, unpushed_commits: 0 });
    const owner = apiAs(await createTestUser());
    const idsIn = async (part: "deletable" | "stale" | "paused") => ((await (await owner.get("/api/lanes")).json()) as LanesPage)[part].map((entry) => entry.laneId);

    expect(await idsIn("deletable")).toContain(laneId);

    expect((await engineer.call("worktree_deleted", { lane_id: laneId })).data).toEqual({ outcome: "deleted" });
    for (const part of ["deletable", "stale", "paused"] as const) expect(await idsIn(part)).not.toContain(laneId);
  });

  it("lists the runs that overlap today in Bangkok, with the names of lanes the other lists leave out", async () => {
    const { engineer, laneId, projectName } = await seedClaimedLane();
    await engineer.call("checkpoint", { lane_id: laneId, commit_sha: "abc1234", notes: "clean", dirty_files: 0, unpushed_commits: 0, end_run: true });
    await engineer.call("close_lane", { lane_id: laneId, outcome: "merged", dirty_files: 0, unpushed_commits: 0 });
    await engineer.call("worktree_deleted", { lane_id: laneId });
    const { start } = bangkokDayBounds(Date.now());
    const runs = [
      ["ended-yesterday", start - 3_600_000, start - 1],
      ["ended-today", start - 3_600_000, start],
      ["started-today", start + 1, start + 2],
    ] as const;
    await env.DB.batch(
      runs.map(([id, startedAt, endedAt]) =>
        env.DB.prepare("INSERT INTO lane_run_log (id, lane_id, started_at, ended_at, end_reason) VALUES (?1, ?2, ?3, ?4, 'ended')").bind(
          `${laneId}-${id}`,
          laneId,
          startedAt,
          endedAt,
        ),
      ),
    );

    const page = await bodyOf<LanesPage>(await apiAs(await createTestUser()).get("/api/lanes"));

    const ofLane = page.runLog.filter((entry) => entry.laneId === laneId);
    expect(ofLane.map((entry) => entry.id)).toEqual(expect.arrayContaining([`${laneId}-ended-today`, `${laneId}-started-today`]));
    expect(ofLane.map((entry) => entry.id)).not.toContain(`${laneId}-ended-yesterday`);
    expect(ofLane.find((entry) => entry.id === `${laneId}-started-today`)).toMatchObject({ laneName: "api", projectName, status: "ended", reason: "ended" });
  });

  it.each(["post", "put", "patch", "delete"] as const)("answers 404 to %s, because the lanes page has no write path", async (method) => {
    const response = await apiAs(await createTestUser())[method]("/api/lanes", {});

    expect(response.status).toBe(404);
  });
});
