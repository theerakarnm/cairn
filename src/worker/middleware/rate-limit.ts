import { createMiddleware } from "hono/factory";
import { ApiError } from "../errors";
import type { AppEnv } from "../types";
import { clientIp } from "./client-ip";

/**
 * Auth endpoints: 20 requests/min per IP (RATE_LIMIT_AUTH in wrangler.jsonc).
 * Keeps bots from burning the daily email quota or guessing passwords.
 */
export const rateLimitAuthByIp = createMiddleware<AppEnv>(async (c, next) => {
  const ip = clientIp(c) ?? "unknown";
  const { success } = await c.env.RATE_LIMIT_AUTH.limit({ key: ip });
  if (!success) throw new ApiError("RATE_LIMITED");
  await next();
});

/**
 * The rest of the API: 120 requests/min per key (RATE_LIMIT_API in wrangler.jsonc).
 * The key is a signed-in user's id, or for /api/mcp one key per IP and one per writer.
 */
export async function enforceApiRateLimit(env: Env, rateLimitKey: string, message?: string) {
  const { success } = await env.RATE_LIMIT_API.limit({ key: rateLimitKey });
  if (!success) throw new ApiError("RATE_LIMITED", message);
}
