import { expect, type Page, test } from "@playwright/test";
import th from "../src/client/i18n/th.json" with { type: "json" };
import { E2E_OWNER_EMAIL, E2E_PASSWORD } from "./test-user";

// `bun run test:e2e` migrates the local D1 and seeds the owner (e2e/global-setup.ts).

test("sign in, see the board, open a lane address directly, then sign out", async ({ page }) => {
  // Nothing can reach Turnstile or Resend.
  await page.context().route(/^(?!http:\/\/localhost:5199\/)/, (route) => route.abort());

  // Signed out, / goes to the Login page.
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel("อีเมล", { exact: true }).fill(E2E_OWNER_EMAIL);
  await page.getByLabel("รหัสผ่าน", { exact: true }).fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "เข้าสู่ระบบ", exact: true }).click();

  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { level: 1, name: "ตอนนี้ต้องทำอะไรไหม" })).toBeVisible();

  // A lane address typed in or reloaded is served the app, which then asks the API (no such lane here).
  await page.goto("/p/e2e-no-project/l/lane-a");
  await expect(page.getByRole("heading", { level: 1, name: "ไม่พบเลนนี้" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "ไม่พบเลนนี้" })).toBeVisible();

  await page.goto("/");
  await page.getByRole("button", { name: "ออกจากระบบ" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { level: 1, name: "เข้าสู่ระบบ" })).toBeVisible();
});

test("owner issues a writer token, sees it once, then revokes it", async ({ page }) => {
  await page.context().route(/^(?!http:\/\/localhost:5199\/)/, (route) => route.abort());
  await signIn(page);

  await page.getByRole("link", { name: th.projectShell.settings, exact: true }).click();
  await expect(page).toHaveURL(/\/settings$/);

  // A name per run keeps reruns from hitting the taken-name conflict.
  const name = `e2e-ba-${Date.now()}`;
  await page.getByRole("textbox", { name: th.settings.issue.name, exact: true }).fill(name);
  await page.getByRole("combobox", { name: th.settings.issue.role }).selectOption({ label: th.settings.roles.ba });
  await page.getByRole("button", { name: th.settings.issue.submit, exact: true }).click();

  const panel = page.getByRole("region", { name: th.settings.issued.title.replace("{{name}}", name) });
  await expect(panel).toBeVisible();
  const field = panel.getByRole("textbox", { name: th.settings.issued.label, exact: true });
  const value = await field.inputValue();
  expect(value).not.toBe("");

  // The plain token is shown once: closing the panel removes it from the page.
  await panel.getByRole("button", { name: th.settings.issued.done, exact: true }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: th.settings.issued.label, exact: true })).toHaveCount(0);
  await expect(page.getByText(value)).toHaveCount(0);
  expect(await page.content()).not.toContain(value);

  const active = page.getByRole("table", { name: th.settings.active.title });
  await expect(active.getByText(name, { exact: true })).toBeVisible();

  // Revoke through the UI so the local D1 stays clean.
  await page.getByRole("button", { name: th.settings.revoke.buttonLabel.replace("{{name}}", name), exact: true }).click();
  await page.getByRole("button", { name: th.settings.revoke.submit, exact: true }).click();
  const revoked = page.getByRole("table", { name: th.settings.revoked.title });
  await expect(revoked.getByText(name, { exact: true })).toBeVisible();
  await expect(active.getByText(name, { exact: true })).toHaveCount(0);
});

async function signIn(page: Page) {
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel("อีเมล", { exact: true }).fill(E2E_OWNER_EMAIL);
  await page.getByLabel("รหัสผ่าน", { exact: true }).fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "เข้าสู่ระบบ", exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
}
