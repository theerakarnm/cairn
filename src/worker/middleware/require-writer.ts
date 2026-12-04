import { createMiddleware } from "hono/factory";
import { createDb } from "../db/client";
import { findActiveWriter } from "../db/writer-tokens";
import { ApiError } from "../errors";
import { hashToken, isWellFormedToken } from "../mcp/token";
import type { WriterEnv } from "../types";
import { clientIp } from "./client-ip";
import { enforceApiRateLimit } from "./rate-limit";

const BEARER = /^Bearer (\S+)$/;

// Bots read English; the browser's Thai texts stay as they are.
const FOREIGN_ORIGIN = "requests from a browser origin are not allowed";
const BAD_TOKEN = "invalid or revoked writer token";
const RATE_LIMITED = "rate limit exceeded, retry later";

/**
 * Lets only a bot with an active writer token through and puts it on `c.var.writer`.
 * The owner's browser session never counts here, and a revoked token stops working on its next request.
 * Order matters: the origin check and the per-IP limit run before any database lookup.
 */
export const requireWriter = createMiddleware<WriterEnv>(async (c, next) => {
  const origin = c.req.header("Origin");
  if (origin !== undefined && origin !== new URL(c.req.url).origin) throw new ApiError("FORBIDDEN", FOREIGN_ORIGIN);
  await enforceApiRateLimit(c.env, `mcp-ip:${clientIp(c) ?? "unknown"}`, RATE_LIMITED);

  const token = BEARER.exec(c.req.header("Authorization") ?? "")?.[1];
  if (token === undefined || !isWellFormedToken(token)) throw new ApiError("UNAUTHORIZED", BAD_TOKEN);
  const writer = await findActiveWriter(createDb(c.env.DB), await hashToken(token));
  if (!writer) throw new ApiError("UNAUTHORIZED", BAD_TOKEN);
  await enforceApiRateLimit(c.env, `writer:${writer.id}`, RATE_LIMITED);

  c.set("writer", writer);
  await next();
});
