import { z } from "zod";
import { ConfigError } from "../errors";

const ownerEmailSchema = z.string().trim().toLowerCase().pipe(z.email());

export class OwnerEmailConfigError extends ConfigError {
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
