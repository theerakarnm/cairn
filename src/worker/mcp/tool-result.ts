import type { CallToolResult } from "@modelcontextprotocol/server";

/** What a tool answers. Refusals carry a stable machine code; the message is for the bot. */
export type ToolResult =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; code: "not_found" | "conflict" | "invalid_input" | "internal_error"; message: string; facts?: Record<string, unknown> };

export function done(data: Record<string, unknown>): ToolResult {
  return { ok: true, data };
}

/** A foreign id and a missing id answer alike, so ids of other projects cannot be probed. */
export function notFound(what: string): ToolResult {
  return { ok: false, code: "not_found", message: `${what} not found` };
}

/** A refusal whose facts sit beside the stable message token, so the bot can act on them. */
export function conflict(message: string, facts?: Record<string, unknown>): ToolResult {
  return { ok: false, code: "conflict", message, ...(facts === undefined ? {} : { facts }) };
}

export function invalidInput(message: string): ToolResult {
  return { ok: false, code: "invalid_input", message };
}

export function toCallToolResult(result: ToolResult): CallToolResult {
  if (result.ok) return { content: [{ type: "text", text: JSON.stringify(result.data) }], structuredContent: result.data };
  const error = { code: result.code, message: result.message, ...result.facts };
  return { isError: true, content: [{ type: "text", text: JSON.stringify(error) }], structuredContent: { error } };
}
