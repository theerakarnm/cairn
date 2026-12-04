import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";

async function namesInSchema(type: "table" | "index") {
  const { results } = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = ?")
    .bind(type)
    .all<{ name: string }>();
  return results.map((row) => row.name);
}

describe("D1 migrations", () => {
  it("create every Better Auth table and the push subscriptions table", async () => {
    const tables = await namesInSchema("table");
    expect(tables).toEqual(expect.arrayContaining(["user", "session", "account", "verification", "push_subscriptions"]));
  });

  it("create the push subscriptions index", async () => {
    const indexes = await namesInSchema("index");
    expect(indexes).toContain("push_subscriptions_user_idx");
  });
});
