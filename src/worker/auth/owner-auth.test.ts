import { env } from "cloudflare:test";
import { hashPassword } from "better-auth/crypto";
import { count, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDb } from "../db/client";
import { account, user, verification } from "../db/schema";
import { type FakeInternet, fakeInternet } from "../test/fake-internet";
import {
  clearAccounts,
  newTestEmail,
  PASSES_TURNSTILE,
  requestResetToken,
  signInAsOwner,
  TEST_PASSWORD,
  testOwnerEmail,
} from "../test/owner-user";
import { TEST_ORIGIN, testBrowser, testEnv } from "../test/test-browser";
import { createAuth } from "./create-auth";

const db = createDb(env.DB);

let internet: FakeInternet;

beforeEach(async () => {
  internet = fakeInternet();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  await clearAccounts();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function requestReset(email: string, browser = testBrowser()) {
  return browser.postJson("/api/auth/request-password-reset", { email }, PASSES_TURNSTILE);
}

function signIn(email: string, password: string, browser = testBrowser()) {
  return browser.postJson("/api/auth/sign-in/email", { email, password });
}

async function rowCount(table: typeof user | typeof verification) {
  const [row] = await db.select({ n: count() }).from(table);
  return row?.n;
}

async function usersWithEmail(email: string) {
  return db.select().from(user).where(eq(user.email, email));
}

describe("the owner's first sign-in", () => {
  it("creates the account from a reset link, sets the password and signs the owner in", async () => {
    const email = testOwnerEmail();
    expect(await usersWithEmail(email)).toHaveLength(0);

    const response = await requestReset(email);

    expect(response.status).toBe(200);
    expect(internet.sentEmails.filter((sent) => sent.to === email)).toHaveLength(1);
    const link = new URL(internet.linkInLastEmailTo(email));
    expect(link.origin + link.pathname).toBe(`${TEST_ORIGIN}/reset-password`);
    const token = link.searchParams.get("token");

    const reset = await testBrowser().postJson("/api/auth/reset-password", { token, newPassword: TEST_PASSWORD });
    expect(reset.status).toBe(200);

    const browser = testBrowser();
    expect((await signIn(email, TEST_PASSWORD, browser)).status).toBe(200);
    const me = await browser.request("/api/me");
    expect(me.status).toBe(200);
    expect(await me.json()).toEqual({ user: { id: expect.any(String), name: expect.any(String), email } });
  });

  it("treats the owner's email in any letter case as the owner", async () => {
    const email = testOwnerEmail();

    const response = await requestReset(email.toUpperCase());

    expect(response.status).toBe(200);
    expect(internet.sentEmails.filter((sent) => sent.to === email)).toHaveLength(1);
    expect(await usersWithEmail(email)).toHaveLength(1);
  });

  it("answers a malformed email (surrounding spaces) with Better Auth's validation error and creates nothing", async () => {
    const response = await requestReset(` ${testOwnerEmail()} `);

    expect(response.status).toBe(400);
    expect(internet.sentEmails).toHaveLength(0);
    expect(await rowCount(user)).toBe(0);
  });

  it("sends a new link to an owner who already has an account, and keeps one user", async () => {
    await signInAsOwner(internet);
    const [existing] = await usersWithEmail(testOwnerEmail());

    const response = await requestReset(testOwnerEmail());

    expect(response.status).toBe(200);
    expect(internet.sentEmails.at(-1)?.to).toBe(testOwnerEmail());
    const after = await usersWithEmail(testOwnerEmail());
    expect(after).toHaveLength(1);
    expect(after[0]?.id).toBe(existing?.id);
  });

  it("answers 200 to two first requests at the same time and leaves one user", async () => {
    const [first, second] = await Promise.all([requestReset(testOwnerEmail()), requestReset(testOwnerEmail())]);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(await usersWithEmail(testOwnerEmail())).toHaveLength(1);
  });

  it("makes the credential account only when the password is set", async () => {
    await requestResetToken(internet);

    expect(await db.select().from(account)).toHaveLength(0);
  });
});

describe("anyone who is not the owner", () => {
  it("gets the owner's answer to a reset request, with no email, no user and no verification row", async () => {
    const ownerAnswer = await requestReset(testOwnerEmail());
    const mailsBefore = internet.sentEmails.length;
    const verificationsBefore = await rowCount(verification);
    const usersBefore = await rowCount(user);

    const stranger = newTestEmail("stranger");
    const response = await requestReset(stranger);

    expect(response.status).toBe(ownerAnswer.status);
    expect(await response.json()).toEqual(await ownerAnswer.json());
    expect(internet.sentEmails).toHaveLength(mailsBefore);
    expect(await rowCount(verification)).toBe(verificationsBefore);
    expect(await rowCount(user)).toBe(usersBefore);
    expect(await usersWithEmail(stranger)).toHaveLength(0);
  });

  it("gets the answer of the owner with a wrong password at sign-in, even when a row for that email exists", async () => {
    await signInAsOwner(internet);
    const stranger = newTestEmail("stranger");
    const strangerId = crypto.randomUUID();
    await db.insert(user).values({ id: strangerId, name: "stranger", email: stranger, emailVerified: true });
    await db.insert(account).values({
      id: crypto.randomUUID(),
      accountId: strangerId,
      providerId: "credential",
      userId: strangerId,
      password: await hashPassword(TEST_PASSWORD),
    });

    const ownerWrong = await signIn(testOwnerEmail(), "wrong-password-9");
    const strangerRight = await signIn(stranger, TEST_PASSWORD);

    expect(ownerWrong.status).toBe(401);
    expect(strangerRight.status).toBe(ownerWrong.status);
    expect(await strangerRight.json()).toEqual(await ownerWrong.json());
    expect(strangerRight.headers.getSetCookie()).toEqual([]);
  });

  it.each([
    ["a stranger", () => newTestEmail("stranger")],
    ["the owner", () => testOwnerEmail()],
  ])("cannot sign up through Better Auth, as %s", async (_who, email) => {
    const response = await testBrowser().postJson(
      "/api/auth/sign-up/email",
      { name: "x", email: email(), password: TEST_PASSWORD },
      PASSES_TURNSTILE,
    );

    expect(response.status).toBe(404);
    expect(await rowCount(user)).toBe(0);
  });

  it("cannot be created as a user through Better Auth's internal adapter", async () => {
    const { internalAdapter } = await createAuth(testEnv, new Request(TEST_ORIGIN)).$context;
    const stranger = newTestEmail("stranger");

    await expect(internalAdapter.createUser({ name: "stranger", email: stranger, emailVerified: false }, { method: "email-password" })).rejects.toThrow();

    expect(await usersWithEmail(stranger)).toHaveLength(0);
  });

  it("is not let in by a session that outlives a change of OWNER_EMAIL", async () => {
    const owner = await signInAsOwner(internet);
    const afterChange = testBrowser({ bindings: { ...testEnv, OWNER_EMAIL: newTestEmail("new-owner") } });
    for (const [name, value] of owner.cookies) afterChange.cookies.set(name, value);

    const response = await afterChange.request("/api/me");

    expect(response.status).toBe(401);
  });
});

describe("Better Auth routes of the old sign-up and recovery flows", () => {
  it("has no /forget-password route", async () => {
    const response = await testBrowser().postJson("/api/auth/forget-password", { email: testOwnerEmail() });

    expect(response.status).toBe(404);
  });
});

describe("Better Auth account endpoints Cairn has no screen for", () => {
  it.each([
    ["/api/auth/sign-up/email", { name: "x", email: "someone-else@example.com", password: "another-pass-12" }],
    ["/api/auth/change-password", { currentPassword: TEST_PASSWORD, newPassword: "brand-new-pass-7" }],
    ["/api/auth/change-email", { newEmail: "someone-else@example.com" }],
    ["/api/auth/update-user", { name: "renamed" }],
    ["/api/auth/delete-user", { password: TEST_PASSWORD }],
  ])("answers 404 to %s with an owner session and changes nothing", async (path, body) => {
    const owner = await signInAsOwner(internet);
    const [before] = await usersWithEmail(testOwnerEmail());
    const usersBefore = await rowCount(user);

    const response = await owner.postJson(path, body);

    expect(response.status).toBe(404);
    expect(await rowCount(user)).toBe(usersBefore);
    expect(await usersWithEmail(testOwnerEmail())).toEqual([before]);
    expect((await signIn(testOwnerEmail(), TEST_PASSWORD)).status).toBe(200);
  });
});

describe.each([
  ["missing", ""],
  ["not an email", "not-an-email"],
])("with OWNER_EMAIL %s", (_name, value) => {
  const misconfigured = () => testBrowser({ bindings: { ...testEnv, OWNER_EMAIL: value } });

  it("answers 500 to a reset request, sends no email and creates nothing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await requestReset(testOwnerEmail(), misconfigured());

    expect(response.status).toBe(500);
    expect((await response.json<{ error: { code: string } }>()).error.code).toBe("INTERNAL_ERROR");
    expect(internet.sentEmails).toHaveLength(0);
    expect(await rowCount(user)).toBe(0);
    expect(await rowCount(verification)).toBe(0);
  });

  it("logs a line that names OWNER_EMAIL and not its value", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    await signIn(testOwnerEmail(), TEST_PASSWORD, misconfigured());

    const lines = log.mock.calls.map((call) => String(call[0]));
    expect(lines.some((line) => line.includes("OWNER_EMAIL"))).toBe(true);
    if (value) expect(lines.some((line) => line.includes(value))).toBe(false);
  });

  it("answers 500 to sign-in", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await signIn(testOwnerEmail(), TEST_PASSWORD, misconfigured());

    expect(response.status).toBe(500);
  });
});

describe("the session cookie", () => {
  it("is HttpOnly, Secure and SameSite=Lax, and keeps the owner signed in", async () => {
    await signInAsOwner(internet);
    const browser = testBrowser();

    const response = await signIn(testOwnerEmail(), TEST_PASSWORD, browser);

    const sessionCookie = response.headers.getSetCookie().find((cookie) => cookie.includes("session_token="));
    expect(sessionCookie).toMatch(/; HttpOnly/i);
    expect(sessionCookie).toMatch(/; Secure/i);
    expect(sessionCookie).toMatch(/; SameSite=Lax/i);
    const session = await (await browser.request("/api/auth/get-session")).json<{ user: { email: string } }>();
    expect(session.user.email).toBe(testOwnerEmail());
  });
});
