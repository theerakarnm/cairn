import { expect, test } from "@playwright/test";
import { E2E_PASSWORD, e2eEmail } from "./test-user";

// `bun run test:e2e` migrates the local D1 and adds this run's user (e2e/global-setup.ts).

test("sign in, see the board placeholder, then sign out", async ({ page }) => {
  // Nothing can reach Turnstile or Resend.
  await page.context().route(/^(?!http:\/\/localhost:5199\/)/, (route) => route.abort());

  // Signed out, / goes to the Login page.
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel("อีเมล", { exact: true }).fill(e2eEmail());
  await page.getByLabel("รหัสผ่าน", { exact: true }).fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "เข้าสู่ระบบ", exact: true }).click();

  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { level: 1, name: "บอร์ดยังไม่พร้อมใช้งาน" })).toBeVisible();

  await page.getByRole("button", { name: "ออกจากระบบ" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { level: 1, name: "เข้าสู่ระบบ" })).toBeVisible();
});
