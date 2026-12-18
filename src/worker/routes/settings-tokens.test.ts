import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { IssueWriterTokenResult, WriterTokenList, WriterTokenView } from "../../shared/schemas/writer-tokens";
import type { WriterRole } from "../../shared/writer-roles";
import { app } from "../app";
import { mayCall, TOOL_NAMES } from "../mcp/permissions";
import { apiAs, bodyOf } from "../test/api";
import { connectMcp, issueToken, postMcp } from "../test/mcp";
import { testEnv } from "../test/test-browser";
import { createTestUser, sessionCookieOf } from "../test/users";

let counter = 0;
function unique(prefix: string) {
  counter += 1;
  return `${prefix}-${counter}`;
}

const BASE = "/api/settings/tokens";
const NOT_FOUND = { error: { code: "not_found", message: "project not found" } };

async function owner() {
  return apiAs(await createTestUser());
}

/** A new project made by a front desk bot. Slugs are unique, because the test database is shared. */
async function newProject() {
  const frontDesk = await connectMcp(await issueToken(unique("example-front-desk"), "front_desk"));
  const slug = unique("example-project");
  const created = await frontDesk.call("create_project", { name: `Project ${slug}`, slug });
  return { id: String(created.data.id), name: `Project ${slug}`, slug };
}

type Api = Awaited<ReturnType<typeof owner>>;

async function issue(api: Api, body: { name: string; role: WriterRole; projectIds: string[] }) {
  const response = await api.post(BASE, body);
  expect(response.status).toBe(201);
  return bodyOf<IssueWriterTokenResult>(response);
}

async function errorOf(response: Response) {
  return { status: response.status, code: (await bodyOf<{ error: { code: string } }>(response)).error.code };
}

async function tokenRowsNamed(name: string) {
  const { results } = await env.DB.prepare("SELECT id FROM writer_tokens WHERE name = ?").bind(name).all<{ id: string }>();
  return results;
}

function toolsOf(role: WriterRole) {
  return TOOL_NAMES.filter((tool) => mayCall(role, tool)).sort();
}

describe("access", () => {
  async function everyEndpoint(headers: Record<string, string>, bindings: Env = testEnv) {
    const send = (method: string, path: string, body?: unknown) =>
      app.request(
        `https://cairn.test${BASE}${path}`,
        { method, headers: { ...headers, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) },
        bindings,
      );
    const id = crypto.randomUUID();
    return Promise.all([
      send("GET", ""),
      send("POST", "", { name: unique("example-access"), role: "ba", projectIds: [] }),
      send("PUT", `/${id}/projects`, { projectIds: [] }),
      send("POST", `/${id}/revoke`),
    ]).then((responses) => responses.map((response) => response.status));
  }

  it("answers 401 without a session", async () => {
    expect(await everyEndpoint({})).toEqual([401, 401, 401, 401]);
  });

  it("answers 401 to a writer token", async () => {
    const token = await issueToken(unique("example-front-desk"), "front_desk");

    expect(await everyEndpoint({ Authorization: `Bearer ${token}` })).toEqual([401, 401, 401, 401]);
  });

  it("answers 401 to a session that is not the owner's", async () => {
    const userId = await createTestUser();

    expect(await everyEndpoint({ Cookie: sessionCookieOf(userId) }, { ...testEnv, OWNER_EMAIL: "someone-else@example.com" })).toEqual([401, 401, 401, 401]);
  });
});

describe("POST /api/settings/tokens", () => {
  it("issues a coordinator token that sees only its project and has the coordinator tools", async () => {
    const api = await owner();
    const project = await newProject();
    const other = await newProject();

    const issued = await issue(api, { name: unique("example-coordinator"), role: "coordinator", projectIds: [project.id] });

    expect(issued.warning).toBeNull();
    expect(issued.token).toMatchObject({ role: "coordinator", projects: [project], revokedAt: null });
    const bot = await connectMcp(issued.plainToken);
    expect((await bot.call("list_projects")).data).toEqual({ projects: [{ ...project, repo: null, created_at: expect.any(Number) }] });
    expect((await bot.call("get_project", { project_id: other.id })).data).toEqual(NOT_FOUND);
    expect(await bot.toolNames()).toEqual(toolsOf("coordinator"));
  });

  it("sends Cache-Control: no-store with the plain token", async () => {
    const response = await (await owner()).post(BASE, { name: unique("example-ba"), role: "ba", projectIds: [] });

    expect(response.status).toBe(201);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it.each(["coordinator", "engineer"] as const)("warns about a %s token with no projects, and the token sees none", async (role) => {
    await newProject();

    const issued = await issue(await owner(), { name: unique(`example-${role}`), role, projectIds: [] });

    expect(issued.warning).toBe("unbound");
    expect(issued.token.projects).toEqual([]);
    const bot = await connectMcp(issued.plainToken);
    expect((await bot.call("list_projects")).data).toEqual({ projects: [] });
  });

  it("refuses a second active token with the same name with 409, and leaves the first one's projects as they were", async () => {
    const api = await owner();
    const kept = await newProject();
    const offered = await newProject();
    const name = unique("example-twin");
    const first = await issue(api, { name, role: "coordinator", projectIds: [kept.id] });

    expect(await errorOf(await api.post(BASE, { name, role: "coordinator", projectIds: [offered.id] }))).toEqual({ status: 409, code: "CONFLICT" });

    const bot = await connectMcp(first.plainToken);
    expect((await bot.call("get_project", { project_id: offered.id })).data).toEqual(NOT_FOUND);
    const listed = await bodyOf<WriterTokenList>(await api.get(BASE));
    expect(listed.active.find((token) => token.id === first.token.id)?.projects).toEqual([kept]);
  });

  it.each([
    ["a bad name", { name: "bad'name", role: "ba", projectIds: [] }],
    ["an empty name", { name: "", role: "ba", projectIds: [] }],
    ["an unknown role", { name: "example-role", role: "owner", projectIds: [] }],
    ["projects that are not a list", { name: "example-shape", role: "coordinator", projectIds: "some-project" }],
  ])("answers 400 to %s", async (_label, body) => {
    expect(await errorOf(await (await owner()).post(BASE, body))).toEqual({ status: 400, code: "VALIDATION_ERROR" });
  });

  // The project is real, so only the role rule can refuse it.
  it.each(["front_desk", "ba"] as const)("answers 400 to an existing project on a %s token and leaves no token behind", async (role) => {
    const project = await newProject();
    const name = unique("example-unbindable");

    const response = await (await owner()).post(BASE, { name, role, projectIds: [project.id] });

    expect(await errorOf(response)).toEqual({ status: 400, code: "VALIDATION_ERROR" });
    expect(await tokenRowsNamed(name)).toEqual([]);
  });

  it("answers 400 to an unknown project id and leaves no token behind", async () => {
    const project = await newProject();
    const name = unique("example-half");

    const response = await (await owner()).post(BASE, { name, role: "coordinator", projectIds: [project.id, crypto.randomUUID()] });

    expect(await errorOf(response)).toEqual({ status: 400, code: "VALIDATION_ERROR" });
    expect(await tokenRowsNamed(name)).toEqual([]);
  });
});

describe("PUT /api/settings/tokens/:id/projects", () => {
  it("takes a project away from a connected bot and gives it back", async () => {
    const api = await owner();
    const project = await newProject();
    const issued = await issue(api, { name: unique("example-engineer"), role: "engineer", projectIds: [project.id] });
    const bot = await connectMcp(issued.plainToken);
    expect((await bot.call("get_project", { project_id: project.id })).isError).toBe(false);

    const removed = await api.put(`${BASE}/${issued.token.id}/projects`, { projectIds: [] });
    expect(removed.status).toBe(200);
    expect((await bodyOf<WriterTokenView>(removed)).projects).toEqual([]);
    expect((await bot.call("get_project", { project_id: project.id })).data).toEqual(NOT_FOUND);

    const restored = await api.put(`${BASE}/${issued.token.id}/projects`, { projectIds: [project.id, project.id] });
    expect((await bodyOf<WriterTokenView>(restored)).projects).toEqual([project]);
    expect((await bot.call("get_project", { project_id: project.id })).isError).toBe(false);
  });

  it("answers 404 to an unknown token and to a revoked one", async () => {
    const api = await owner();
    const issued = await issue(api, { name: unique("example-coordinator"), role: "coordinator", projectIds: [] });
    await api.post(`${BASE}/${issued.token.id}/revoke`);

    for (const id of [crypto.randomUUID(), issued.token.id]) {
      expect(await errorOf(await api.put(`${BASE}/${id}/projects`, { projectIds: [] }))).toEqual({ status: 404, code: "NOT_FOUND" });
    }
  });

  it.each(["front_desk", "ba"] as const)("answers 400 to a %s token", async (role) => {
    const api = await owner();
    const project = await newProject();
    const issued = await issue(api, { name: unique(`example-${role}`), role, projectIds: [] });

    expect(await errorOf(await api.put(`${BASE}/${issued.token.id}/projects`, { projectIds: [project.id] }))).toEqual({ status: 400, code: "VALIDATION_ERROR" });
  });

  it("answers 400 to an unknown project and keeps the bindings", async () => {
    const api = await owner();
    const project = await newProject();
    const issued = await issue(api, { name: unique("example-coordinator"), role: "coordinator", projectIds: [project.id] });

    const response = await api.put(`${BASE}/${issued.token.id}/projects`, { projectIds: [crypto.randomUUID()] });

    expect(await errorOf(response)).toEqual({ status: 400, code: "VALIDATION_ERROR" });
    const listed = await bodyOf<WriterTokenList>(await api.get(BASE));
    expect(listed.active.find((token) => token.id === issued.token.id)?.projects).toEqual([project]);
  });
});

describe("POST /api/settings/tokens/:id/revoke", () => {
  it("stops the token on its next request, refuses a second revoke with 409, and frees the name", async () => {
    const api = await owner();
    const name = unique("example-revoked");
    const issued = await issue(api, { name, role: "front_desk", projectIds: [] });
    const auth = { Authorization: `Bearer ${issued.plainToken}` };
    expect((await postMcp({ jsonrpc: "2.0", id: 1, method: "tools/list" }, auth)).status).toBe(200);

    const revoked = await api.post(`${BASE}/${issued.token.id}/revoke`);
    expect(revoked.status).toBe(200);
    expect((await bodyOf<WriterTokenView>(revoked)).revokedAt).toEqual(expect.any(Number));
    expect((await postMcp({ jsonrpc: "2.0", id: 2, method: "tools/list" }, auth)).status).toBe(401);

    expect(await errorOf(await api.post(`${BASE}/${issued.token.id}/revoke`))).toEqual({ status: 409, code: "CONFLICT" });
    await issue(api, { name, role: "front_desk", projectIds: [] });
  });

  it("keeps the bindings of a revoked token", async () => {
    const api = await owner();
    const project = await newProject();
    const issued = await issue(api, { name: unique("example-coordinator"), role: "coordinator", projectIds: [project.id] });

    const revoked = await api.post(`${BASE}/${issued.token.id}/revoke`);

    expect((await bodyOf<WriterTokenView>(revoked)).projects).toEqual([project]);
  });

  it("answers 404 to an unknown token", async () => {
    expect(await errorOf(await (await owner()).post(`${BASE}/${crypto.randomUUID()}/revoke`))).toEqual({ status: 404, code: "NOT_FOUND" });
  });
});

describe("GET /api/settings/tokens", () => {
  it("lists active tokens newest first and revoked ones apart, with their projects", async () => {
    const api = await owner();
    const project = await newProject();
    const frontDesk = await issue(api, { name: unique("example-front-desk"), role: "front_desk", projectIds: [] });
    const coordinator = await issue(api, { name: unique("example-coordinator"), role: "coordinator", projectIds: [project.id] });
    const gone = await issue(api, { name: unique("example-gone"), role: "ba", projectIds: [] });
    await api.post(`${BASE}/${gone.token.id}/revoke`);

    const response = await api.get(BASE);

    expect(response.status).toBe(200);
    const { active, revoked, projects } = await bodyOf<WriterTokenList>(response);
    expect(projects).toContainEqual({ id: project.id, name: project.name, slug: project.slug, repo: null });
    expect(projects.map((entry) => entry.name)).toEqual([...projects.map((entry) => entry.name)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
    const activeIds = active.map((token) => token.id);
    expect(activeIds.indexOf(coordinator.token.id)).toBeLessThan(activeIds.indexOf(frontDesk.token.id));
    expect(activeIds).not.toContain(gone.token.id);
    expect(active.find((token) => token.id === frontDesk.token.id)).toEqual({
      id: frontDesk.token.id,
      name: frontDesk.token.name,
      role: "front_desk",
      projects: "all",
      createdAt: expect.any(Number),
      revokedAt: null,
    });
    expect(active.find((token) => token.id === coordinator.token.id)?.projects).toEqual([{ id: project.id, name: project.name, slug: project.slug }]);
    expect(revoked.find((token) => token.id === gone.token.id)).toMatchObject({ role: "ba", projects: "all", revokedAt: expect.any(Number) });
    expect(revoked.map((token) => token.revokedAt)).toEqual([...revoked.map((token) => token.revokedAt)].sort((a, b) => Number(b) - Number(a)));
  });

  it("lists each project's GitHub repo", async () => {
    const api = await owner();
    const frontDesk = await connectMcp(await issueToken(unique("example-front-desk"), "front_desk"));
    const slug = unique("example-project");
    const repo = `example-org/${slug}`;
    const created = await frontDesk.call("create_project", { name: `Project ${slug}`, slug, repo });

    const { projects } = await bodyOf<WriterTokenList>(await api.get(BASE));

    expect(projects).toContainEqual({ id: created.data.id, name: `Project ${slug}`, slug, repo });
  });

  it("never sends a token or its hash", async () => {
    const api = await owner();
    const issued = await issue(api, { name: unique("example-secret"), role: "ba", projectIds: [] });
    const [row] = (await env.DB.prepare("SELECT token_hash FROM writer_tokens WHERE id = ?").bind(issued.token.id).all<{ token_hash: string }>()).results;

    const text = await (await api.get(BASE)).text();

    expect(text).not.toContain(issued.plainToken);
    expect(text).not.toContain(row?.token_hash);
    expect(text).not.toMatch(/token_?hash/i);
    expect(text).not.toMatch(/[0-9a-f]{64}/);
  });
});
