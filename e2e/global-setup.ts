import { execFileSync } from "node:child_process";
import { hashPassword } from "better-auth/crypto";
import { E2E_OWNER_EMAIL, E2E_PASSWORD } from "./test-user";

/**
 * Seeds the owner (OWNER_EMAIL of the e2e dev server) in the local D1 for this
 * run, as the password reset flow would leave them: a credential account with a
 * password hashed by Better Auth itself. No email is sent and no Turnstile check
 * is needed. The smoke test then signs in through the Login page.
 */
export default async function globalSetup() {
  const userId = crypto.randomUUID();
  const passwordHash = await hashPassword(E2E_PASSWORD);
  const sql = [
    // The local D1 outlives a run, and the owner email is unique.
    `DELETE FROM user WHERE email = '${E2E_OWNER_EMAIL}';`,
    `INSERT INTO user (id, name, email, email_verified) VALUES ('${userId}', 'e2e', '${E2E_OWNER_EMAIL}', 1);`,
    "INSERT INTO account (id, account_id, provider_id, user_id, password)",
    `VALUES ('${crypto.randomUUID()}', '${userId}', 'credential', '${userId}', '${passwordHash}');`,
  ].join(" ");
  execFileSync("bunx", ["wrangler", "d1", "execute", "cairn", "--local", "--command", sql], { stdio: ["ignore", "ignore", "inherit"] });
}
