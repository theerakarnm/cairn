import { type AuthContext, APIError, BASE_ERROR_CODES } from "better-auth";
import { createAuthMiddleware } from "better-auth/api";
import { z } from "zod";
import { isOwnerEmail, ownerEmail } from "./owner";

/** The same email check Better Auth runs on these routes, so a body it would refuse is left for it to refuse. */
const credentialsBody = z.object({ email: z.email(), password: z.string().optional() });

/**
 * Only the owner can sign in, and the owner's account is created by the first password reset request.
 * A request for anyone else gets the answer Better Auth gives for an unknown email or a wrong password.
 */
export function ownerOnly(env: Env) {
  return createAuthMiddleware(async (ctx) => {
    if (ctx.path !== "/request-password-reset" && ctx.path !== "/sign-in/email") return;
    const body = credentialsBody.safeParse(ctx.body);
    if (!body.success) return;
    const { email, password } = body.data;

    if (ctx.path === "/sign-in/email" && !isOwnerEmail(env, email)) {
      // Hash like a real attempt, so response time does not tell the owner's email from another.
      await ctx.context.password.hash(password ?? "");
      throw APIError.from("UNAUTHORIZED", BASE_ERROR_CODES.INVALID_EMAIL_OR_PASSWORD);
    }

    if (ctx.path === "/request-password-reset" && isOwnerEmail(env, email)) await createOwner(ctx.context.internalAdapter, ownerEmail(env));
  });
}

async function createOwner(adapter: AuthContext["internalAdapter"], email: string) {
  if (await adapter.findUserByEmail(email)) return;
  try {
    await adapter.createUser({ email, name: email.split("@")[0] ?? email, emailVerified: true }, { method: "email-password" });
  } catch (error) {
    // Two first requests at once: the other one won the race.
    if (!(await adapter.findUserByEmail(email))) throw error;
  }
}
