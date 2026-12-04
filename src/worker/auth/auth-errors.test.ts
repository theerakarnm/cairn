import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type FakeInternet, fakeInternet } from "../test/fake-internet";
import { newTestEmail, signInAsOwner, TEST_PASSWORD, testOwnerEmail } from "../test/owner-user";
import { testBrowser } from "../test/test-browser";

let internet: FakeInternet;

beforeEach(() => {
  internet = fakeInternet();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function signIn(email: string, password: string) {
  return testBrowser().postJson("/api/auth/sign-in/email", { email, password });
}

const thai = expect.stringMatching(/[\u0E00-\u0E7F]/);

describe("sign-in errors", () => {
  it("answers 401 INVALID_CREDENTIALS in Thai for a wrong password", async () => {
    await signInAsOwner(internet);

    const response = await signIn(testOwnerEmail(), "wrong-password-9");

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: { code: "INVALID_CREDENTIALS", message: thai } });
  });

  it("answers 401 INVALID_CREDENTIALS for an unknown email", async () => {
    const response = await signIn(newTestEmail(), TEST_PASSWORD);

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: { code: "INVALID_CREDENTIALS" } });
  });

  it("answers 400 VALIDATION_ERROR in Thai for a malformed email", async () => {
    const response = await signIn("not-an-email", TEST_PASSWORD);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: { code: "VALIDATION_ERROR", message: thai } });
  });
});

describe("password reset errors", () => {
  it("answers 400 INVALID_TOKEN in Thai for an unknown token", async () => {
    const response = await testBrowser().postJson("/api/auth/reset-password", {
      token: "made-up-token",
      newPassword: "new-password-1",
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: { code: "INVALID_TOKEN", message: thai } });
  });
});
