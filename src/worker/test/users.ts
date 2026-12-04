import { env } from "cloudflare:test";
import { makeSignature } from "better-auth/crypto";
import { createAuth } from "../auth/create-auth";
import { createDb } from "../db/client";
import { user } from "../db/schema";
import { newTestEmail } from "./owner-user";
import { TEST_ORIGIN } from "./test-browser";

/** The session cookie of each user createTestUser signed in, for apiAs. */
const sessionCookies = new Map<string, string>();
const emails = new Map<string, string>();

/** Adds a verified user and signs them in with a real Better Auth session in the local D1, so each test works on its own data. */
export async function createTestUser() {
  const auth = await createAuth(env, new Request(TEST_ORIGIN)).$context;
  const id = `test-user-${crypto.randomUUID()}`;
  const email = newTestEmail();
  await createDb(env.DB).insert(user).values({ id, name: "ผู้ทดสอบ", email, emailVerified: true });
  emails.set(id, email);
  const { token } = await auth.internalAdapter.createSession(id);

  // Signed the way Better Auth signs its own session cookie.
  const signedToken = `${token}.${await makeSignature(token, auth.secret)}`;
  sessionCookies.set(id, `${auth.authCookies.sessionToken.name}=${encodeURIComponent(signedToken)}`);
  return id;
}

/** The email of a user made by createTestUser. */
export function emailOf(userId: string) {
  const email = emails.get(userId);
  if (!email) throw new Error(`${userId} was not made by createTestUser`);
  return email;
}

/** The Cookie header of a user made by createTestUser. */
export function sessionCookieOf(userId: string) {
  const cookie = sessionCookies.get(userId);
  if (!cookie) throw new Error(`${userId} was not made by createTestUser`);
  return cookie;
}
