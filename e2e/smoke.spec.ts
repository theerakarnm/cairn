import { expect, test } from "@playwright/test";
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
