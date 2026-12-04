import { createMiddleware } from "hono/factory";
import { createDb } from "../db/client";
import { findActiveWriter } from "../db/writer-tokens";
import { ApiError } from "../errors";
import { hashToken, isWellFormedToken } from "../mcp/token";
import type { WriterEnv } from "../types";
import { clientIp } from "./client-ip";
import { enforceApiRateLimit } from "./rate-limit";

const BEARER = /^Bearer (\S+)$/;

/**
 * Lets only a bot with an active writer token through and puts it on `c.var.writer`.
 * The owner's browser session never counts here, and a revoked token stops working on its next request.
 * Order matters: the origin check and the per-IP limit run before any database lookup.
 */
export const requireWriter = createMiddleware<WriterEnv>(async (c, next) => {
  const origin = c.req.header("Origin");
  if (origin !== undefined && origin !== new URL(c.req.url).origin) throw new ApiError("FORBIDDEN");
  await enforceApiRateLimit(c.env, `mcp-ip:${clientIp(c) ?? "unknown"}`);

  const token = BEARER.exec(c.req.header("Authorization") ?? "")?.[1];
  if (token === undefined || !isWellFormedToken(token)) throw new ApiError("UNAUTHORIZED");
  const writer = await findActiveWriter(createDb(c.env.DB), await hashToken(token));
  if (!writer) throw new ApiError("UNAUTHORIZED");
  await enforceApiRateLimit(c.env, `writer:${writer.id}`);

  c.set("writer", writer);
  await next();
});
