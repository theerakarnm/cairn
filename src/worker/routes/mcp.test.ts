import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../app";
import { revokeWriterToken } from "../mcp/token-admin";
import { type FakeInternet, fakeInternet } from "../test/fake-internet";
import { connectMcp, issueToken, postMcp, testSqlRunner } from "../test/mcp";
import { signInAsOwner } from "../test/owner-user";
import { testEnv } from "../test/test-browser";

const LIST_TOOLS = { jsonrpc: "2.0", id: 1, method: "tools/list" };

function createProject(id: number, slug: string) {
  return {
    jsonrpc: "2.0",
    id,
    method: "tools/call",
    params: { name: "create_project", arguments: { name: "Example", slug } },
  };
}

let counter = 0;
function unique(prefix: string) {
  counter += 1;
  return `${prefix}-${counter}`;
}

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

async function projectSlugs() {
  const { results } = await env.DB.prepare("SELECT slug FROM projects").all<{ slug: string }>();
  return results.map((row) => row.slug);
}

describe("MCP endpoint with the real client", () => {
  it("initializes, lists tools and calls one", async () => {
    const mcp = await connectMcp(await issueToken(unique("example-front-desk"), "front_desk"));

    expect(await mcp.toolNames()).toContain("create_project");
    const slug = unique("example-project");
    expect((await mcp.call("create_project", { name: "Example Project", slug })).isError).toBe(false);

    const { projects } = (await mcp.call("list_projects")).data as { projects: { slug: string }[] };
    expect(projects.map((project) => project.slug)).toContain(slug);
  });
});

describe("token authentication", () => {
  it.each([
    ["no Authorization header", {}],
    ["a token that is not well formed", { Authorization: "Bearer not-a-token" }],
    ["another scheme", { Authorization: "Basic abc" }],
    ["a well formed token nobody holds", bearer(`cairn_${"A".repeat(43)}`)],
  ])("answers 401 UNAUTHORIZED for %s", async (_label, headers) => {
    const response = await postMcp(LIST_TOOLS, headers);

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: { code: "UNAUTHORIZED" } });
  });

  it("answers 401 for a revoked token on its very next request", async () => {
    const name = unique("example-revoked");
    const token = await issueToken(name, "front_desk");
    expect((await postMcp(LIST_TOOLS, bearer(token))).status).toBe(200);

    await revokeWriterToken(testSqlRunner, { name });

    expect((await postMcp(LIST_TOOLS, bearer(token))).status).toBe(401);
  });

  it("does not accept the owner's browser session", async () => {
    const internet: FakeInternet = fakeInternet();
    try {
      const owner = await signInAsOwner(internet);

      const response = await owner.postJson("/api/mcp", LIST_TOOLS);

      expect(response.status).toBe(401);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("refuses a request from another origin even with a valid token, and accepts its own origin", async () => {
    const token = await issueToken(unique("example-origin"), "front_desk");

    const foreign = await postMcp(LIST_TOOLS, { ...bearer(token), Origin: "https://other.example.com" });
    expect(foreign.status).toBe(403);
    expect(await foreign.json()).toMatchObject({ error: { code: "FORBIDDEN" } });

    expect((await postMcp(LIST_TOOLS, { ...bearer(token), Origin: "https://cairn.test" })).status).toBe(200);
  });
});

describe("refusal messages", () => {
  const ENGLISH = /^[\x20-\x7e]+$/;

  it("are English for a bot, with the same status and code", async () => {
    const token = await issueToken(unique("example-english"), "front_desk");
    const foreign = await postMcp(LIST_TOOLS, { ...bearer(token), Origin: "https://other.example.com" });
    const unauthorized = await postMcp(LIST_TOOLS, {});
    const limited = await postMcp(LIST_TOOLS, bearer(token), { ...testEnv, RATE_LIMIT_API: { limit: async () => ({ success: false }) } });

    for (const [response, status, code] of [
      [foreign, 403, "FORBIDDEN"],
      [unauthorized, 401, "UNAUTHORIZED"],
      [limited, 429, "RATE_LIMITED"],
    ] as const) {
      const body = await response.json<{ error: { code: string; message: string } }>();
      expect(response.status).toBe(status);
      expect(body.error.code).toBe(code);
      expect(body.error.message).toMatch(ENGLISH);
    }
  });

  it("stay Thai for the browser's own endpoints", async () => {
    const response = await app.request("https://cairn.test/api/me", {}, testEnv);

    expect(response.status).toBe(401);
    expect((await response.json<{ error: { message: string } }>()).error.message).toBe("กรุณาเข้าสู่ระบบก่อน");
  });
});

describe("rate limits", () => {
  let keys: string[];
  beforeEach(() => {
    keys = [];
  });
  afterEach(() => {
    keys = [];
  });

  function limiter(allow: (key: string) => boolean): RateLimit {
    return {
      limit: async ({ key }) => {
        keys.push(key);
        return { success: allow(key) };
      },
    };
  }

  it("counts by IP first and by writer second, and lets requests through under the limits", async () => {
    const name = unique("example-limited");
    const token = await issueToken(name, "front_desk");
    const writerId = (await env.DB.prepare("SELECT id FROM writer_tokens WHERE name = ?").bind(name).first<{ id: string }>())?.id;

    const response = await postMcp(LIST_TOOLS, { ...bearer(token), "CF-Connecting-IP": "203.0.113.7" }, { ...testEnv, RATE_LIMIT_API: limiter(() => true) });

    expect(response.status).toBe(200);
    expect(keys).toEqual(["mcp-ip:203.0.113.7", `writer:${writerId}`]);
  });

  it("uses the key mcp-ip:unknown when Cloudflare sent no address", async () => {
    await postMcp(LIST_TOOLS, {}, { ...testEnv, RATE_LIMIT_API: limiter(() => true) });

    expect(keys).toEqual(["mcp-ip:unknown"]);
  });

  it("answers 429 over the IP limit before looking at the token", async () => {
    const response = await postMcp(LIST_TOOLS, bearer("garbage"), { ...testEnv, RATE_LIMIT_API: limiter(() => false) });

    expect(response.status).toBe(429);
    expect(keys).toEqual(["mcp-ip:unknown"]);
  });

  it("answers 429 when one writer is over its own limit", async () => {
    const token = await issueToken(unique("example-busy"), "front_desk");

    const response = await postMcp(LIST_TOOLS, bearer(token), { ...testEnv, RATE_LIMIT_API: limiter((key) => !key.startsWith("writer:")) });

    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({ error: { code: "RATE_LIMITED" } });
  });
});

describe("request shape", () => {
  it("refuses a body over 128 KiB, whether or not it declares its length, and runs nothing", async () => {
    const token = await issueToken(unique("example-big"), "front_desk");
    const slug = unique("example-oversized");
    const message = JSON.stringify(createProject(1, slug));
    const padded = message + " ".repeat(128 * 1024);

    const declared = await postMcp(padded, bearer(token));
    const chunk = new TextEncoder().encode(" ".repeat(64 * 1024));
    const chunked = await postMcp(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(message));
          for (let sent = 0; sent < 3; sent += 1) controller.enqueue(chunk);
          controller.close();
        },
      }),
      bearer(token),
    );

    expect(declared.status).toBe(400);
    expect(chunked.status).toBe(400);
    expect(await projectSlugs()).not.toContain(slug);
  });

  it("refuses a JSON-RPC batch, so one request cannot hide many calls from the rate limit", async () => {
    const token = await issueToken(unique("example-batch"), "front_desk");
    const [first, second] = [unique("example-batch-a"), unique("example-batch-b")];

    const response = await postMcp([createProject(1, first), createProject(2, second)], bearer(token));

    expect(response.status).toBe(400);
    expect(await projectSlugs()).not.toEqual(expect.arrayContaining([first]));
    expect(await projectSlugs()).not.toEqual(expect.arrayContaining([second]));
  });

  it("refuses a body that is not JSON", async () => {
    const token = await issueToken(unique("example-junk"), "front_desk");

    expect((await postMcp("not json", bearer(token))).status).toBe(400);
  });

  it("refuses to open subscription streams", async () => {
    const token = await issueToken(unique("example-listen"), "front_desk");
    const listen = {
      jsonrpc: "2.0",
      id: 1,
      method: "subscriptions/listen",
      params: {
        _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} },
        notifications: { toolsListChanged: true },
      },
    };

    const response = await postMcp(listen, { ...bearer(token), "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "subscriptions/listen" });

    expect(await response.text()).toContain("Subscription limit reached");
  });

  it("answers 405 to GET, which would open a stream", async () => {
    const token = await issueToken(unique("example-get"), "front_desk");

    const response = await app.request("https://cairn.test/api/mcp", { headers: bearer(token) }, testEnv);

    expect(response.status).toBe(405);
  });
});

describe("unexpected errors inside a tool", () => {
  it("are logged without detail and answered with a generic internal error", async () => {
    const failingDb = new Proxy(env.DB, {
      get(target, property) {
        if (property === "prepare") {
          return (sql: string) => {
            if (sql.includes('insert into "projects"')) throw new Error("secret-detail");
            return target.prepare(sql);
          };
        }
        const value = Reflect.get(target, property);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const mcp = await connectMcp(await issueToken(unique("example-failing"), "front_desk"), { ...testEnv, DB: failingDb });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    const outcome = await mcp.call("create_project", { name: "Example", slug: unique("example-fail") });

    expect(outcome.isError).toBe(true);
    expect(outcome.data).toEqual({ error: { code: "internal_error", message: "Internal error" } });
    expect(outcome.text).not.toContain("secret-detail");
    expect(logged).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(logged.mock.calls[0]?.[0]))).toMatchObject({
      level: "error",
      code: "INTERNAL_ERROR",
      route: "/api/mcp",
      detail: "tool create_project failed",
    });
    expect(String(logged.mock.calls[0]?.[0])).not.toContain("secret-detail");
    logged.mockRestore();
  });
});
