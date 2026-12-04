import { createMcpHandler, readRequestBody } from "@modelcontextprotocol/server";
import { Hono } from "hono";
import { ApiError } from "../errors";
import { logError } from "../log";
import { requireWriter } from "../middleware/require-writer";
import { createWriterServer } from "../mcp/server";
import type { WriterEnv } from "../types";

const MAX_BODY_BYTES = 128 * 1024;

/** Parses the body that was actually read. A batch is refused: it would count as one request for the rate limit. */
async function readSingleMessage(request: Request) {
  const read = await readRequestBody(request, MAX_BODY_BYTES);
  if (read.tooLarge) throw new ApiError("VALIDATION_ERROR");
  let message: unknown;
  try {
    message = JSON.parse(read.text);
  } catch {
    throw new ApiError("VALIDATION_ERROR");
  }
  if (Array.isArray(message)) throw new ApiError("VALIDATION_ERROR");
  return message;
}

/** The only write path of the board: a remote MCP server for bots. */
export const mcpRoutes = new Hono<WriterEnv>()
  .use(requireWriter)

  .post("/", async (c) => {
    const parsedBody = await readSingleMessage(c.req.raw);
    const handler = createMcpHandler(() => createWriterServer(c.env, c.var.writer, c.get("requestId"), (work) => c.executionCtx.waitUntil(work)), {
      maxSubscriptions: 0,
      // The SDK's error can hold board text, so only a fixed line is logged.
      onerror: () =>
        logError({ level: "error", requestId: c.get("requestId"), code: "INTERNAL_ERROR", route: "/api/mcp", method: "POST", status: 500, detail: "mcp sdk error" }),
    });
    return handler.fetch(c.req.raw, { parsedBody });
  })

  .all("/", (c) => c.body(null, 405, { Allow: "POST" }));
