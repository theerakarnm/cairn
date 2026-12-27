import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { connectMcp, issueToken, postMcp, testSqlRunner } from "../test/mcp";
import { bindWriterToken, issueWriterToken, revokeWriterToken, type SqlRunner, TokenAdminError } from "./token-admin";

let counter = 0;
function unique(prefix: string) {
  counter += 1;
  return `${prefix}-${counter}`;
}

async function projectWithSlug() {
  const frontDesk = await connectMcp(await issueToken(unique("example-front-desk"), "front_desk"));
  const slug = unique("example-project");
  const created = await frontDesk.call("create_project", { name: "Example", slug });
  return { frontDesk, slug, projectId: String(created.data.id) };
}

async function rowsNamed(name: string) {
  const { results } = await env.DB.prepare("SELECT token_hash FROM writer_tokens WHERE name = ?").bind(name).all<{ token_hash: string }>();
  return results;
}

describe("issueWriterToken", () => {
  it("returns a token that works on the endpoint and stores only its hash", async () => {
    const name = unique("example-bot");
    const { token } = await issueWriterToken(testSqlRunner, { name, role: "front_desk", projectSlugs: [] });

    expect(token).toMatch(/^cairn_[A-Za-z0-9_-]{43}$/);
    expect((await postMcp({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { Authorization: `Bearer ${token}` })).status).toBe(200);
    const [row] = await rowsNamed(name);
    expect(row?.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row?.token_hash).not.toContain(token);
  });

  it("binds a coordinator to the projects it is issued with", async () => {
    const { frontDesk, slug, projectId } = await projectWithSlug();
    await frontDesk.call("create_backlog_item", { project_id: projectId, title: "Item", chat_url: "https://chat.example.com/1" });

    const coordinator = await connectMcp(await issueToken(unique("example-coordinator"), "coordinator", [slug]));

    expect((await coordinator.call("get_project", { project_id: projectId })).isError).toBe(false);
  });

  it("binds an engineer to the projects it is issued with, and to no others", async () => {
    const { frontDesk, slug, projectId } = await projectWithSlug();
    const otherSlug = unique("example-other");
    const otherProjectId = String((await frontDesk.call("create_project", { name: "Other", slug: otherSlug })).data.id);

    const engineer = await connectMcp(await issueToken(unique("example-engineer"), "engineer", [slug]));

    expect((await engineer.call("get_project", { project_id: projectId })).isError).toBe(false);
    expect((await engineer.call("get_project", { project_id: otherProjectId })).data).toEqual({
      error: { code: "not_found", message: "project not found" },
    });
    expect((await engineer.call("list_projects")).data).toEqual({ projects: [{ id: projectId, name: "Example", slug, repo: null, created_at: expect.any(Number) }] });
  });

  it("warns about a coordinator or engineer token with no projects, and only then", async () => {
    const { slug } = await projectWithSlug();

    const unbound = await issueWriterToken(testSqlRunner, { name: unique("example-unbound"), role: "coordinator", projectSlugs: [] });
    const bound = await issueWriterToken(testSqlRunner, { name: unique("example-bound"), role: "coordinator", projectSlugs: [slug] });
    const unboundEngineer = await issueWriterToken(testSqlRunner, { name: unique("example-unbound-engineer"), role: "engineer", projectSlugs: [] });
    const boundEngineer = await issueWriterToken(testSqlRunner, { name: unique("example-bound-engineer"), role: "engineer", projectSlugs: [slug] });
    const other = await issueWriterToken(testSqlRunner, { name: unique("example-ba"), role: "ba", projectSlugs: [] });

    expect(unbound.warning).toContain("`bind`");
    expect(bound.warning).toBeNull();
    expect(unboundEngineer.warning).toContain("`bind`");
    expect(boundEngineer.warning).toBeNull();
    expect(other.warning).toBeNull();
  });

  it("fails loudly on an unknown project slug and leaves no token behind", async () => {
    const { slug } = await projectWithSlug();
    const name = unique("example-half");

    await expect(issueWriterToken(testSqlRunner, { name, role: "coordinator", projectSlugs: [slug, "no-such-project"] })).rejects.toThrow(
      "Unknown project slug: no-such-project",
    );

    expect(await rowsNamed(name)).toEqual([]);
    await expect(issueWriterToken(testSqlRunner, { name, role: "coordinator", projectSlugs: [slug] })).resolves.toHaveProperty("token");
  });

  it("revokes the new token and rethrows when binding the projects fails", async () => {
    const { slug } = await projectWithSlug();
    const name = unique("example-bindfail");
    const failOnBind: SqlRunner = (sql) => (sql.includes("writer_token_projects") ? Promise.reject(new Error("bind failed")) : testSqlRunner(sql));

    await expect(issueWriterToken(failOnBind, { name, role: "coordinator", projectSlugs: [slug] })).rejects.toThrow("bind failed");

    const { results } = await env.DB.prepare("SELECT revoked_at FROM writer_tokens WHERE name = ?").bind(name).all<{ revoked_at: number | null }>();
    expect(results.map((row) => row.revoked_at !== null)).toEqual([true]);
    await expect(issueWriterToken(testSqlRunner, { name, role: "coordinator", projectSlugs: [slug] })).resolves.toHaveProperty("token");
  });

  it("refuses a second active token with the same name, until the first is revoked", async () => {
    const name = unique("example-twin");
    await issueWriterToken(testSqlRunner, { name, role: "ba", projectSlugs: [] });

    await expect(issueWriterToken(testSqlRunner, { name, role: "ba", projectSlugs: [] })).rejects.toThrow("already exists");

    await revokeWriterToken(testSqlRunner, { name });
    await expect(issueWriterToken(testSqlRunner, { name, role: "ba", projectSlugs: [] })).resolves.toHaveProperty("token");
  });

  it.each([
    ["a name with a quote", { name: "bad'name", role: "ba", projectSlugs: [] }],
    ["an empty name", { name: "", role: "ba", projectSlugs: [] }],
    ["an unknown role", { name: "example-role", role: "owner", projectSlugs: [] }],
    ["projects on a role that cannot have them", { name: "example-fd", role: "front_desk", projectSlugs: ["example-project"] }],
    ["projects on a ba", { name: "example-ba-bound", role: "ba", projectSlugs: ["example-project"] }],
    ["a slug with a quote", { name: "example-slug", role: "coordinator", projectSlugs: ["a'b"] }],
  ])("refuses %s", async (_label, input) => {
    await expect(issueWriterToken(testSqlRunner, input)).rejects.toBeInstanceOf(TokenAdminError);
    expect(await rowsNamed(input.name)).toEqual([]);
  });
});

describe("bindWriterToken", () => {
  it("grants a coordinator access to another project", async () => {
    const { slug, projectId } = await projectWithSlug();
    const name = unique("example-coordinator");
    const coordinator = await connectMcp((await issueWriterToken(testSqlRunner, { name, role: "coordinator", projectSlugs: [] })).token);
    expect((await coordinator.call("get_project", { project_id: projectId })).isError).toBe(true);

    await bindWriterToken(testSqlRunner, { name, projectSlugs: [slug] });

    expect((await coordinator.call("get_project", { project_id: projectId })).isError).toBe(false);
  });

  it("grants an engineer access to another project", async () => {
    const { slug, projectId } = await projectWithSlug();
    const name = unique("example-engineer");
    const engineer = await connectMcp((await issueWriterToken(testSqlRunner, { name, role: "engineer", projectSlugs: [] })).token);
    expect((await engineer.call("get_project", { project_id: projectId })).isError).toBe(true);

    await bindWriterToken(testSqlRunner, { name, projectSlugs: [slug] });

    expect((await engineer.call("get_project", { project_id: projectId })).isError).toBe(false);
  });

  it("fails loudly for an unknown slug, an unknown token and a role that cannot be bound", async () => {
    const { slug } = await projectWithSlug();
    const coordinator = unique("example-coordinator");
    await issueWriterToken(testSqlRunner, { name: coordinator, role: "coordinator", projectSlugs: [] });
    const frontDesk = unique("example-front-desk");
    await issueWriterToken(testSqlRunner, { name: frontDesk, role: "front_desk", projectSlugs: [] });

    await expect(bindWriterToken(testSqlRunner, { name: coordinator, projectSlugs: ["no-such-project"] })).rejects.toThrow("Unknown project slug");
    await expect(bindWriterToken(testSqlRunner, { name: "example-nobody", projectSlugs: [slug] })).rejects.toThrow("No active token");
    await expect(bindWriterToken(testSqlRunner, { name: frontDesk, projectSlugs: [slug] })).rejects.toThrow("Only a coordinator or engineer");
  });
});

describe("revokeWriterToken", () => {
  it("fails loudly for a name with no active token", async () => {
    await expect(revokeWriterToken(testSqlRunner, { name: "example-nobody" })).rejects.toThrow("No active token");
  });
});
