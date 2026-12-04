import { createMiddleware } from "hono/factory";
import { emailHasAccount } from "../auth/user-queries";
import { ApiError } from "../errors";
import type { AppEnv } from "../types";

/**
 * Email sign-up for an address that already has an account (verified or still
 * pending) answers 409 EMAIL_TAKEN. Better Auth on its own would answer a
 * silent success here.
 */
export const rejectTakenEmail = createMiddleware<AppEnv>(async (c, next) => {
  const body = await c.req.raw
    .clone()
    .json<{ email?: unknown }>()
    .catch(() => ({ email: undefined }));
  // Better Auth itself answers a missing or malformed email.
  if (typeof body.email !== "string") return next();
  if (await emailHasAccount(c.env.DB, body.email)) throw new ApiError("EMAIL_TAKEN");

  await next();
});
