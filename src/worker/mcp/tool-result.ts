import type { CallToolResult } from "@modelcontextprotocol/server";

/** What a tool answers. Refusals carry a stable machine code; the message is for the bot. */
export type ToolResult =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; code: "not_found" | "conflict" | "internal_error"; message: string };

export function done(data: Record<string, unknown>): ToolResult {
  return { ok: true, data };
}

/** A foreign id and a missing id answer alike, so ids of other projects cannot be probed. */
export function notFound(what: string): ToolResult {
  return { ok: false, code: "not_found", message: `${what} not found` };
}

export function conflict(message: string): ToolResult {
  return { ok: false, code: "conflict", message };
}

export function toCallToolResult(result: ToolResult): CallToolResult {
  if (result.ok) return { content: [{ type: "text", text: JSON.stringify(result.data) }], structuredContent: result.data };
  const error = { code: result.code, message: result.message };
  return { isError: true, content: [{ type: "text", text: JSON.stringify(error) }], structuredContent: { error } };
}
