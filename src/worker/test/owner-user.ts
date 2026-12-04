import { env } from "cloudflare:test";
import { ownerEmail } from "../auth/owner";
import { type FakeInternet, PASSING_TURNSTILE_TOKEN } from "./fake-internet";
import { type TestBrowser, testBrowser } from "./test-browser";

export const TEST_PASSWORD = "correct-horse-1";

/** Headers for forgot-password requests, which need a Turnstile token. */
export const PASSES_TURNSTILE = { "x-turnstile-token": PASSING_TURNSTILE_TOKEN };

export function newTestEmail(name = "user") {
  return `${name}-${crypto.randomUUID()}@example.com`;
}

/** The OWNER_EMAIL of the test env. */
export function testOwnerEmail() {
  return ownerEmail(env);
}

/** Deletes every user, session, account and verification row, so a test can start with no owner account. */
export async function clearAccounts() {
  await env.DB.batch(["verification", "session", "account", "user"].map((table) => env.DB.prepare(`DELETE FROM ${table}`)));
}

/** Asks for a password reset link for `email` and returns the token from the email. */
export async function requestResetToken(internet: FakeInternet, email = testOwnerEmail(), browser = testBrowser()) {
  const response = await browser.postJson("/api/auth/request-password-reset", { email }, PASSES_TURNSTILE);
  if (!response.ok) throw new Error(`Test reset request failed: HTTP ${response.status}`);
  const token = new URL(internet.linkInLastEmailTo(testOwnerEmail())).searchParams.get("token");
  if (!token) throw new Error("The reset email has no token");
  return token;
}

/**
 * Makes the owner sign in the way the real owner does: asks for a reset link
 * (which creates the account on the first request), sets the password with it
 * and signs in. Returns a browser that holds the session cookie.
 */
export async function signInAsOwner(internet: FakeInternet, browser: TestBrowser = testBrowser()): Promise<TestBrowser> {
  const token = await requestResetToken(internet);
  const reset = await testBrowser().postJson("/api/auth/reset-password", { token, newPassword: TEST_PASSWORD });
  if (!reset.ok) throw new Error(`Test password reset failed: HTTP ${reset.status}`);
  const signedIn = await browser.postJson("/api/auth/sign-in/email", { email: testOwnerEmail(), password: TEST_PASSWORD });
  if (!signedIn.ok) throw new Error(`Test sign-in failed: HTTP ${signedIn.status}`);
  return browser;
}
