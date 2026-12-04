import { z } from "zod";

const ownerEmailSchema = z.string().trim().toLowerCase().pipe(z.email());

/**
 * The one email that may sign in, from the OWNER_EMAIL secret.
 * A missing or malformed value is an operational error: it throws, so every auth request answers 500 instead of letting anyone in.
 * The message names the variable and never its value.
 */
export function ownerEmail(env: Env) {
  const parsed = ownerEmailSchema.safeParse(env.OWNER_EMAIL);
  if (!parsed.success) throw new Error("OWNER_EMAIL is missing or is not a valid email address");
  return parsed.data;
}

export function isOwnerEmail(env: Env, email: string) {
  return email.toLowerCase() === ownerEmail(env);
}
