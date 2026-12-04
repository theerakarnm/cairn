import { act, fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import th from "../i18n/th.json";
import { answer, apiError, lastJsonSentTo, signedInAs, signedOut, testMe } from "../test/fake-api";
import { findPageAlert, openPage } from "../test/render-app";

beforeEach(() => {
  signedOut();
});

function fillIn(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

function logIn(email = "narin@example.com", password = "correct-horse-1") {
  fillIn(th.auth.emailLabel, email);
  fillIn(th.auth.passwordLabel, password);
  act(() => screen.getByRole("button", { name: th.auth.login.submit }).click());
}

describe("Login page", () => {
  it("has the mockup's fields and links", async () => {
    await openPage("/login");

    expect(screen.getByRole("heading", { level: 1, name: th.pages.login.title })).toBeTruthy();
    expect(screen.getByRole("link", { name: th.auth.login.forgotPassword }).getAttribute("href")).toBe("/forgot-password");
    expect(screen.getByRole("link", { name: th.auth.login.signUp }).getAttribute("href")).toBe("/signup");
  });

  it("shows and hides the password", async () => {
    await openPage("/login");
    const password = screen.getByLabelText<HTMLInputElement>(th.auth.passwordLabel);

    act(() => screen.getByRole("button", { name: th.auth.showPasswordLabel }).click());
    expect(password.type).toBe("text");
    act(() => screen.getByRole("button", { name: th.auth.hidePasswordLabel }).click());
    expect(password.type).toBe("password");
  });

  it("signs in with email and password, then goes to the page in ?next=", async () => {
    answer("POST /api/auth/sign-in/email", {});
    const router = await openPage(`/login?next=${encodeURIComponent("/app/inbox")}`);
    signedInAs(testMe());

    logIn();

    await screen.findByRole("heading", { level: 1, name: th.pages.inbox.title });
    expect(router.state.location.pathname).toBe("/app/inbox");
    expect(await lastJsonSentTo("POST /api/auth/sign-in/email")).toEqual({
      email: "narin@example.com",
      password: "correct-horse-1",
    });
  });

  it("marks the password and shows the Thai text for a wrong password", async () => {
    answer("POST /api/auth/sign-in/email", apiError(401, "INVALID_CREDENTIALS"));
    await openPage("/login");

    logIn();

    expect((await findPageAlert()).textContent).toContain(th.errors.api.INVALID_CREDENTIALS);
    expect(screen.getByLabelText(th.auth.passwordLabel).getAttribute("aria-invalid")).toBe("true");
  });

  it.each([
    ["EMAIL_NOT_VERIFIED", 403],
    ["RATE_LIMITED", 429],
  ] as const)("shows the Thai text for %s", async (code, status) => {
    answer("POST /api/auth/sign-in/email", apiError(status, code));
    await openPage("/login");

    logIn();

    expect((await findPageAlert()).textContent).toContain(th.errors.api[code]);
  });
});
