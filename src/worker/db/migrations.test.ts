import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

async function namesInSchema(type: "table" | "index") {
  const { results } = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = ?")
    .bind(type)
    .all<{ name: string }>();
  return results.map((row) => row.name);
}

describe("D1 migrations", () => {
  it("create exactly the Better Auth tables and the push subscriptions table", async () => {
    const tables = await namesInSchema("table");
    const appTables = tables.filter((name) => !name.startsWith("sqlite_") && !name.startsWith("_cf_") && name !== "d1_migrations");
    expect(appTables.sort()).toEqual(["account", "push_subscriptions", "session", "user", "verification"]);
  });

  it("create the push subscriptions index", async () => {
    const indexes = await namesInSchema("index");
    expect(indexes).toContain("push_subscriptions_user_idx");
  });
});
