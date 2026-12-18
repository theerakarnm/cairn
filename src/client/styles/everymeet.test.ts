import { describe, expect, it } from "vitest";
import everymeetCss from "./everymeet.css?raw";
import tokensCss from "./tokens.css?raw";

/** The custom properties each innermost rule sets, with its selector. */
function customPropertyRules(css: string) {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return [...withoutComments.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map((rule) => ({ selector: (rule[1] ?? "").trim(), names: [...(rule[2] ?? "").matchAll(/(--[\w-]+)\s*:/g)].map((name) => name[1] ?? "") }))
    .filter((rule) => rule.names.length > 0);
}

const rules = customPropertyRules(everymeetCss);
const setNames = new Set(rules.flatMap((rule) => rule.names));

describe("Everymeet tokens", () => {
  it("are all prefixed --em- and set only on the .em wrapper", () => {
    expect(rules.map((rule) => rule.selector)).toEqual([".em", '[data-theme="dark"] .em']);
    for (const name of setNames) expect(name).toMatch(/^--em-/);
  });

  it("never set a token of the app's own design system", () => {
    const appNames = customPropertyRules(tokensCss).flatMap((rule) => rule.names);

    expect(appNames).toEqual(expect.arrayContaining(["--space-4", "--accent", "--font-body"]));
    expect(appNames.filter((name) => setNames.has(name))).toEqual([]);
  });

  it("set every token the parts use, and the dark theme only changes tokens the light theme sets", () => {
    const used = [...everymeetCss.matchAll(/var\((--em-[\w-]+)\)/g)].map((match) => match[1]);
    const [light, dark] = rules;

    expect(used.filter((name) => name === undefined || !setNames.has(name))).toEqual([]);
    expect(dark?.names.filter((name) => !light?.names.includes(name))).toEqual([]);
  });
});

function luminance(hex: string) {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((start) => {
    const channel = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

describe("danger badge", () => {
  it.each([
    ["light", 0],
    ["dark", 1],
  ])("keeps its text at AA contrast (4.5:1) on its background in the %s theme", (_theme, index) => {
    const block = everymeetCss.match(/(?:^|\n)(?:\.em|\[data-theme="dark"\] \.em) \{[^}]*\}/g)?.[index] ?? "";
    const color = (name: string) => block.match(new RegExp(`${name}:\\s*(#[0-9a-f]{6})`))?.[1] ?? "";
    const [lighter = 0, darker = 0] = [luminance(color("--em-danger")), luminance(color("--em-danger-soft"))].sort((a, b) => b - a);

    expect((lighter + 0.05) / (darker + 0.05)).toBeGreaterThanOrEqual(4.5);
  });
});
