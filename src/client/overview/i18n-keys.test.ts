import { describe, expect, it } from "vitest";
import th from "../i18n/th.json";

// The overview and the header, as source text.
const sources = import.meta.glob<string>(["./*.tsx", "../components/AppHeader.tsx", "../push/PushChoice.tsx", "!./*.test.tsx"], { query: "?raw", import: "default", eager: true });

const KEY = /["'`]((?:overview|header)\.[\w.]+)["'`]/g;

function textAt(key: string): unknown {
  return key.split(".").reduce<unknown>((node, part) => (typeof node === "object" && node !== null ? (node as Record<string, unknown>)[part] : undefined), th);
}

describe("overview and header text", () => {
  it("reads the sources", () => {
    expect(Object.keys(sources).sort()).toEqual(expect.arrayContaining(["../components/AppHeader.tsx", "../push/PushChoice.tsx", "./OverviewView.tsx", "./MobileOverview.tsx"]));
  });

  it("uses only keys that are Thai strings in th.json", () => {
    const keys = [...new Set(Object.values(sources).flatMap((source) => [...source.matchAll(KEY)].map((match) => match[1] ?? "")))];

    expect(keys.length).toBeGreaterThan(30);
    expect(keys.filter((key) => typeof textAt(key) !== "string")).toEqual([]);
  });

  it("hard-codes no Thai text", () => {
    for (const [file, source] of Object.entries(sources)) expect({ file, thai: source.match(/[\u0E00-\u0E7F]+/g) }).toEqual({ file, thai: null });
  });
});
