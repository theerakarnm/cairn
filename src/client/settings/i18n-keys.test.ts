import { describe, expect, it } from "vitest";
import th from "../i18n/th.json";

// The settings page, as source text. The .ts files hold keys too (the role labels).
const sources = import.meta.glob<string>(["./*.tsx", "./*.ts", "!./*.test.ts", "!./*.test.tsx"], { query: "?raw", import: "default", eager: true });

const KEY = /["'`]((?:settings)\.[\w.]+)["'`]/g;

function textAt(key: string): unknown {
  return key.split(".").reduce<unknown>((node, part) => (typeof node === "object" && node !== null ? (node as Record<string, unknown>)[part] : undefined), th);
}

describe("settings page text", () => {
  it("reads the sources", () => {
    expect(Object.keys(sources).sort()).toEqual(
      expect.arrayContaining(["./IssueTokenForm.tsx", "./IssuedTokenPanel.tsx", "./ProjectPicker.tsx", "./ProjectRepos.tsx", "./SettingsContent.tsx", "./SettingsView.tsx", "./TokenTables.tsx", "./role-labels.ts"]),
    );
  });

  it("uses only keys that are Thai strings in th.json", () => {
    const keys = [...new Set(Object.values(sources).flatMap((source) => [...source.matchAll(KEY)].map((match) => match[1] ?? "")))];

    expect(keys.length).toBeGreaterThan(30);
    expect(keys.filter((key) => typeof textAt(key) !== "string")).toEqual([]);
  });

  it("builds no key at run time and hard-codes no Thai text", () => {
    for (const [file, source] of Object.entries(sources)) {
      expect({ file, buildsKeys: /\bt\(`/.test(source) }).toEqual({ file, buildsKeys: false });
      expect({ file, thai: source.match(/[\u0E00-\u0E7F]+/g) }).toEqual({ file, thai: null });
    }
  });
});
