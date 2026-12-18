import { describe, expect, it } from "vitest";
import th from "../i18n/th.json";

// The project and lane pages, as source text: every component file in this folder.
const sources = import.meta.glob<string>(["./*.tsx", "!./*.test.tsx"], { query: "?raw", import: "default", eager: true });

const KEY = /["'`]((?:app|projectShell|projectPage|lanePage|taskPage|laneState|taskState)\.[\w.]+)["'`]/g;

function textAt(key: string): unknown {
  return key.split(".").reduce<unknown>((node, part) => (typeof node === "object" && node !== null ? (node as Record<string, unknown>)[part] : undefined), th);
}

describe("project and lane page text", () => {
  it("reads the page sources", () => {
    expect(Object.keys(sources).sort()).toEqual(
      expect.arrayContaining(["./Badges.tsx", "./LaneContent.tsx", "./LaneView.tsx", "./PageStatus.tsx", "./ProjectContent.tsx", "./ProjectShell.tsx", "./ProjectView.tsx", "./TaskContent.tsx", "./TaskView.tsx"]),
    );
  });

  it("uses only keys that are Thai strings in th.json", () => {
    const keys = [...new Set(Object.values(sources).flatMap((source) => [...source.matchAll(KEY)].map((match) => match[1] ?? "")))];

    expect(keys.length).toBeGreaterThan(50);
    expect(keys.filter((key) => typeof textAt(key) !== "string")).toEqual([]);
  });

  it("builds no key at run time and hard-codes no Thai text", () => {
    for (const [file, source] of Object.entries(sources)) {
      expect({ file, buildsKeys: /\bt\(`/.test(source) }).toEqual({ file, buildsKeys: false });
      expect({ file, thai: source.match(/[\u0E00-\u0E7F]+/g) }).toEqual({ file, thai: null });
    }
  });
});
