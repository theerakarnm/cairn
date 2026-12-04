import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { drizzle } from "drizzle-orm/d1";
import { LIMITS } from "../../shared/constants";
import * as authSchema from "../db/auth-schema";
import { createUserSettingsOnce } from "../db/user-settings";
import { sendEmail } from "../email/send-email";
import { resetPasswordTemplate, VERIFICATION_LINK_HOURS, verifyEmailTemplate, welcomeEmailTemplate } from "../email/templates";
import { createBetterAuthLogger } from "./better-auth-logger";
import { requestTimezone, withTimezoneOf } from "./request-timezone";

/** Where links in auth emails land in the client app. */
const VERIFY_EMAIL_PAGE = "/verify-email";
const RESET_PASSWORD_PAGE = "/reset-password";
const APP_HOME_PAGE = "/today";

/** The app's origin: BETTER_AUTH_URL when set, else the origin of this request. */
export function appOrigin(env: Env, request: Request) {
  return env.BETTER_AUTH_URL || new URL(request.url).origin;
}

/**
 * Better Auth for one request. The Worker has no long-lived process,
 * so the auth instance is built from this request's env and origin.
 * `requestId` goes on Better Auth's log lines.
 */
export function createAuth(env: Env, request: Request, requestId?: string) {
  const origin = appOrigin(env, request);

  return betterAuth({
    baseURL: origin,
    basePath: "/api/auth",
    trustedOrigins: [origin],
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(drizzle(env.DB), { provider: "sqlite", schema: authSchema }),
    logger: createBetterAuthLogger(requestId),
    // The Workers Rate Limiting bindings do this (middleware/rate-limit.ts).
    rateLimit: { enabled: false },
    advanced: {
      useSecureCookies: true,
      defaultCookieAttributes: { httpOnly: true, secure: true, sameSite: "lax" },
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: LIMITS.passwordMinLength,
      revokeSessionsOnPasswordReset: true,
      async sendResetPassword({ user, token }) {
        const link = `${origin}${RESET_PASSWORD_PAGE}?token=${encodeURIComponent(token)}`;
        await sendEmail(env, { to: user.email, ...resetPasswordTemplate(link, user.name) });
      },
    },
    databaseHooks: {
      session: {
        create: {
          // The first sign-in creates the user's settings row.
          after: (session) => createUserSettingsOnce(env.DB, session.userId, requestTimezone(request)),
        },
      },
    },
    // Auth errors that Better Auth answers with a redirect come back to the login page as ?error=...
    onAPIError: { errorURL: `${origin}/login` },
    emailVerification: {
      autoSignInAfterVerification: true,
      expiresIn: VERIFICATION_LINK_HOURS * 3600,
      // Runs only when an email goes from unverified to verified, so once per account.
      // Awaited, not waitUntil: the request has no execution context in tests, and the send is one fast call.
      async afterEmailVerification(user) {
        try {
          await sendEmail(env, { to: user.email, ...welcomeEmailTemplate(`${origin}${APP_HOME_PAGE}`, user.name) });
        } catch (error) {
          // A failed welcome must never undo verification. No recipient, body or link in the log.
          const name = error instanceof Error ? error.name : "unknown";
          console.error(JSON.stringify({ level: "error", event: "welcome_email.failed", error: name }));
        }
      },
      // An unverified user who tries to sign in gets a fresh link (the old one may be lost or expired).
      sendOnSignIn: true,
      async sendVerificationEmail({ user, url }) {
        const link = withTimezoneOf(request, new URL(url));
        link.searchParams.set("callbackURL", VERIFY_EMAIL_PAGE);
        await sendEmail(env, { to: user.email, ...verifyEmailTemplate(link.href, user.name) });
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
export type AuthUser = Auth["$Infer"]["Session"]["user"];
export type AuthSession = Auth["$Infer"]["Session"]["session"];
