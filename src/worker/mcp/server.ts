import { McpServer } from "@modelcontextprotocol/server";
import { createDb } from "../db/client";
import { scopeOf, type Writer } from "../db/writer-tokens";
import { mayCall, TOOL_NAMES } from "./permissions";
import { TOOLS, type ToolContext } from "./tools";

/** One server per request, holding only the tools this writer's role may call. Any other tool is unknown to it. */
export function createWriterServer(env: Env, writer: Writer, requestId: string, defer: ToolContext["defer"]) {
  const server = new McpServer({ name: "cairn", version: "1.0.0" });
  const context = { env, db: createDb(env.DB), scope: scopeOf(writer), role: writer.role, holder: writer.name, requestId, defer };
  for (const name of TOOL_NAMES) {
    if (mayCall(writer.role, name)) TOOLS[name](server, name, context);
  }
  return server;
}
