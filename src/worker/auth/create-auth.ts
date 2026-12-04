import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { drizzle } from "drizzle-orm/d1";
import { LIMITS } from "../../shared/constants";
import * as authSchema from "../db/auth-schema";
import { sendEmail } from "../email/send-email";
import { resetPasswordTemplate } from "../email/templates";
import { createBetterAuthLogger } from "./better-auth-logger";
import { isOwnerEmail, ownerEmail } from "./owner";
import { ownerOnly } from "./owner-hooks";

/** Where the link in the reset email lands in the client app. */
const RESET_PASSWORD_PAGE = "/reset-password";

/** The app's origin: BETTER_AUTH_URL when set, else the origin of this request. */
function appOrigin(env: Env, request: Request) {
  return env.BETTER_AUTH_URL || new URL(request.url).origin;
}

/**
 * Better Auth for one request. The Worker has no long-lived process,
 * so the auth instance is built from this request's env and origin.
 * `requestId` goes on Better Auth's log lines.
 */
export function createAuth(env: Env, request: Request, requestId?: string) {
  const origin = appOrigin(env, request);
  // Read once up front: a missing OWNER_EMAIL fails the request before anything is created.
  ownerEmail(env);

  return betterAuth({
    baseURL: origin,
    basePath: "/api/auth",
    trustedOrigins: [origin],
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(drizzle(env.DB), { provider: "sqlite", schema: authSchema }),
    logger: createBetterAuthLogger(requestId),
    // The Workers Rate Limiting bindings do this (middleware/rate-limit.ts).
    rateLimit: { enabled: false },
    // Cairn has no screen for these, and the owner's email and password change only through the reset flow.
    disabledPaths: ["/sign-up/email", "/change-password", "/change-email", "/update-user", "/delete-user"],
    advanced: {
      useSecureCookies: true,
      defaultCookieAttributes: { httpOnly: true, secure: true, sameSite: "lax" },
    },
    // The one guard on every path that creates a user (sign-up is also off, the owner is made by the first reset request).
    databaseHooks: {
      user: {
        create: {
          async before(newUser) {
            if (!isOwnerEmail(env, newUser.email)) throw new APIError("FORBIDDEN", { message: "Only the owner can have an account" });
          },
        },
      },
    },
    hooks: { before: ownerOnly(env) },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: LIMITS.passwordMinLength,
      revokeSessionsOnPasswordReset: true,
      async sendResetPassword({ user, token }) {
        if (!isOwnerEmail(env, user.email)) return;
        const link = `${origin}${RESET_PASSWORD_PAGE}?token=${encodeURIComponent(token)}`;
        await sendEmail(env, { to: user.email, ...resetPasswordTemplate(link, user.name) });
      },
    },
    // Auth errors that Better Auth answers with a redirect come back to the login page as ?error=...
    onAPIError: { errorURL: `${origin}/login` },
  });
}

type Auth = ReturnType<typeof createAuth>;
export type AuthUser = Auth["$Infer"]["Session"]["user"];
export type AuthSession = Auth["$Infer"]["Session"]["session"];
