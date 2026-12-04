import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type FakeInternet, fakeInternet } from "../test/fake-internet";
import { newTestEmail, signUpVerifiedUser } from "../test/sign-up-user";
import { testBrowser } from "../test/test-browser";

let internet: FakeInternet;

beforeEach(() => {
  internet = fakeInternet();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("GET /api/me", () => {
  it("answers 401 without a session", async () => {
    const response = await testBrowser().request("/api/me");

    expect(response.status).toBe(401);
  });

  it("returns only the id, name and email of the signed-in user", async () => {
    const email = newTestEmail("somchai");
    const browser = await signUpVerifiedUser(internet, email);

    const response = await browser.request("/api/me");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ user: { id: expect.any(String), name: email.split("@")[0], email } });
  });
});
