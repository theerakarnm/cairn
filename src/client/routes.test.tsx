import { fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";
import { AppProviders } from "./AppProviders";
import th from "./i18n/th.json";
import { routes } from "./routes";
import { answer, apiError, signedInAs, signedOut, testMe } from "./test/fake-api";
import { stubSystemPrefersDark } from "./theme/test-utils";

function renderAt(path: string) {
  stubSystemPrefersDark(false);
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <AppProviders>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return router;
}

beforeEach(() => localStorage.clear());

describe("routes", () => {
  it.each([
    ["/login", th.pages.login.title],
    ["/forgot-password", th.pages.forgotPassword.title],
    ["/reset-password", th.pages.resetPassword.title],
    ["/no-such-page", th.pages.notFound.title],
  ])("%s shows its page to a signed-out visitor", async (path, title) => {
    signedOut();
    renderAt(path);

    expect(await screen.findByRole("heading", { level: 1, name: title })).toBeTruthy();
  });

  it.each(["/signup", "/verify-email"])("%s, a removed page, shows not found", async (path) => {
    signedOut();
    renderAt(path);

    expect(await screen.findByRole("heading", { level: 1, name: th.pages.notFound.title })).toBeTruthy();
  });

  it.each(["/app", "/app/today", "/app/settings", "/onboarding/1", "/today", "/task/t1"])(
    "%s, an address of the removed todo app, shows not found to a signed-in user",
    async (path) => {
      const router = renderAt(path);

      expect(await screen.findByRole("heading", { level: 1, name: th.pages.notFound.title })).toBeTruthy();
      expect(router.state.location.pathname).toBe(path);
    },
  );
});

describe("the overview at /", () => {
  it("sends a signed-out visitor to Login", async () => {
    signedOut();
    const router = renderAt("/");

    await screen.findByRole("heading", { level: 1, name: th.pages.login.title });
    expect(router.state.location.pathname).toBe("/login");
  });

  it("shows a signed-in user the overview", async () => {
    renderAt("/");

    expect(await screen.findByRole("heading", { level: 1, name: th.overview.title })).toBeTruthy();
    expect(await screen.findByText(th.overview.noProjects)).toBeTruthy();
    expect(screen.getByRole("button", { name: th.header.signOut })).toBeTruthy();
  });

  it("sends a signed-in user from Login to the overview", async () => {
    const router = renderAt("/login");

    await screen.findByRole("heading", { level: 1, name: th.overview.title });
    expect(router.state.location.pathname).toBe("/");
  });

  it("has no theme control and follows the system setting", async () => {
    renderAt("/");
    await screen.findByRole("heading", { level: 1, name: th.overview.title });

    expect(screen.queryByRole("radio")).toBeNull();
    expect(document.documentElement.dataset.theme).toBe("light");
  });

  it("signs out and returns to Login", async () => {
    signedInAs(testMe());
    answer("POST /api/auth/sign-out", () => {
      signedOut();
      return { success: true };
    });
    const router = renderAt("/");
    await screen.findByRole("heading", { level: 1, name: th.overview.title });

    fireEvent.click(screen.getByRole("button", { name: th.header.signOut }));

    await screen.findByRole("heading", { level: 1, name: th.pages.login.title });
    expect(router.state.location.pathname).toBe("/login");
  });

  it("shows the user why sign-out failed and stays on the overview", async () => {
    answer("POST /api/auth/sign-out", apiError(500, "INTERNAL_ERROR"));
    renderAt("/");
    await screen.findByRole("heading", { level: 1, name: th.overview.title });

    fireEvent.click(screen.getByRole("button", { name: th.header.signOut }));

    expect((await screen.findByRole("alert")).textContent).toContain(th.errors.api.INTERNAL_ERROR);
    expect(screen.getByRole("heading", { level: 1, name: th.overview.title })).toBeTruthy();
  });
});
