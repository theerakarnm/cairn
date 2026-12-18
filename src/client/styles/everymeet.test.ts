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
