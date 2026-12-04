import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { app } from "../app";
import { issueWriterToken, type SqlRunner } from "../mcp/token-admin";
import { TEST_ORIGIN, testEnv } from "./test-browser";

export const MCP_URL = `${TEST_ORIGIN}/api/mcp`;

/** Runs the operator script's SQL on the test database. */
export const testSqlRunner: SqlRunner = async (sql) => {
  const { results } = await env.DB.prepare(sql).all<Record<string, unknown>>();
  return results;
};

/** Issues a writer token the way the operator script does. Names must be unique per test file run. */
export async function issueToken(name: string, role: string, projectSlugs: string[] = []) {
  const { token } = await issueWriterToken(testSqlRunner, { name, role, projectSlugs });
  return token;
}

/** Calls the real app, as a bot's HTTP client would. */
export async function postMcp(body: unknown, headers: Record<string, string> = {}, bindings: Env = testEnv) {
  const ctx = createExecutionContext();
  const response = await app.request(
    MCP_URL,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
      body: typeof body === "string" || body instanceof ReadableStream ? body : JSON.stringify(body),
    },
    bindings,
    ctx,
  );
  // Work the route deferred (push) must be done before a test looks at its effects.
  await waitOnExecutionContext(ctx);
  return response;
}

export type ToolOutcome = { isError: boolean; data: Record<string, unknown>; text: string };

/** A real MCP client talking to the real app. */
export async function connectMcp(token: string, bindings: Env = testEnv) {
  const client = new Client({ name: "example-bot", version: "1.0.0" });
  const contexts: ExecutionContext[] = [];
  const transport = new StreamableHTTPClientTransport(new URL(MCP_URL), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
    fetch: async (url, init) => {
      const ctx = createExecutionContext();
      contexts.push(ctx);
      return app.request(String(url), init, bindings, ctx);
    },
  });
  await client.connect(transport);

  async function call(name: string, args: Record<string, unknown> = {}): Promise<ToolOutcome> {
    const result = await client.callTool({ name, arguments: args });
    // Work the tool deferred (push) must be done before a test looks at its effects.
    await Promise.all(contexts.splice(0).map((ctx) => waitOnExecutionContext(ctx)));
    const [first] = result.content;
    return { isError: result.isError === true, data: (result.structuredContent ?? {}) as Record<string, unknown>, text: first?.type === "text" ? first.text : "" };
  }

  async function toolNames() {
    return (await client.listTools()).tools.map((tool) => tool.name).sort();
  }

  return { client, call, toolNames };
}
