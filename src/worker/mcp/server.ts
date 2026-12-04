import { McpServer } from "@modelcontextprotocol/server";
import { createDb } from "../db/client";
import { scopeOf, type Writer } from "../db/writer-tokens";
import { mayCall, TOOL_NAMES } from "./permissions";
import { TOOLS } from "./tools";

/** One server per request, holding only the tools this writer's role may call. Any other tool is unknown to it. */
export function createWriterServer(env: Env, writer: Writer, requestId: string) {
  const server = new McpServer({ name: "cairn", version: "1.0.0" });
  const context = { db: createDb(env.DB), scope: scopeOf(writer), requestId };
  for (const name of TOOL_NAMES) {
    if (mayCall(writer.role, name)) TOOLS[name](server, name, context);
  }
  return server;
}
