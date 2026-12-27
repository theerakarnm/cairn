import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

type AssetsConfig = { not_found_handling?: string; run_worker_first?: string[] };

// wrangler.jsonc allows whole-line comments; the URLs in its values also hold "//", so only whole lines are dropped.
function assetsConfig(): AssetsConfig {
  const json = readFileSync("wrangler.jsonc", "utf8")
    .split("\n")
    .filter((line) => !line.trim().startsWith("//"))
    .join("\n");
  return JSON.parse(json).assets;
}

function matchesGlob(pattern: string, path: string) {
  const regex = new RegExp(`^${pattern.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);
  return regex.test(path);
}

// The Worker never sees a page address: a hard reload of a deep link must fall back to index.html.
describe("deep links on a hard reload", () => {
  it.each(["/p/example", "/p/example/l/lane-a", "/p/example/l/0190aaaa-0000-7000-8000-000000000001"])("%s is served the app, not the Worker", (path) => {
    const assets = assetsConfig();

    expect(assets.not_found_handling).toBe("single-page-application");
    expect((assets.run_worker_first ?? []).filter((pattern) => matchesGlob(pattern, path))).toEqual([]);
  });

  it("still sends the API to the Worker", () => {
    expect(assetsConfig().run_worker_first?.some((pattern) => matchesGlob(pattern, "/api/projects/example"))).toBe(true);
  });
});
