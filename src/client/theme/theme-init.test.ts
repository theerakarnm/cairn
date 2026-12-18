import { afterEach, describe, expect, it, vi } from "vitest";
import themeInitScript from "../../../public/theme-init.js?raw";
import { LEGACY_THEME_STORAGE_KEY, resolveTheme } from "./resolve-theme";
import { stubSystemPrefersDark } from "./test-utils";

// public/theme-init.js runs before React to avoid a flash of the wrong theme.
// It cannot import TypeScript, so this test keeps it in step with resolveTheme.
describe("theme-init.js", () => {
  afterEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.theme;
    vi.unstubAllGlobals();
  });

  it.each([true, false])("matches resolveTheme when the system prefers dark = %s, whatever an old version saved", (systemPrefersDark) => {
    localStorage.setItem(LEGACY_THEME_STORAGE_KEY, systemPrefersDark ? "light" : "dark");
    stubSystemPrefersDark(systemPrefersDark);

    new Function(themeInitScript)();

    expect(document.documentElement.dataset.theme).toBe(resolveTheme(systemPrefersDark));
  });
});
