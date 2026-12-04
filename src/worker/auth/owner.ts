import { z } from "zod";

const ownerEmailSchema = z.string().trim().toLowerCase().pipe(z.email());

/** A fixed message naming the setting, never its value: handleError may log it. */
export class OwnerEmailConfigError extends Error {
  constructor() {
    super("OWNER_EMAIL is missing or is not a valid email address");
  }
}

/**
 * The one email that may sign in, from the OWNER_EMAIL secret.
 * A missing or malformed value is an operational error: it throws, so every auth request answers 500 instead of letting anyone in.
 */
export function ownerEmail(env: Env) {
  const parsed = ownerEmailSchema.safeParse(env.OWNER_EMAIL);
  if (!parsed.success) throw new OwnerEmailConfigError();
  return parsed.data;
}

export function isOwnerEmail(env: Env, email: string) {
  return email.toLowerCase() === ownerEmail(env);
}
