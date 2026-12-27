import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LEGACY_THEME_STORAGE_KEY } from "./resolve-theme";
import { stubSystemPrefersDark } from "./test-utils";
import { ThemeProvider } from "./ThemeProvider";

describe("ThemeProvider", () => {
  afterEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.theme;
    vi.unstubAllGlobals();
  });

  it("ignores a theme saved by an older version and removes it", () => {
    stubSystemPrefersDark(false);
    localStorage.setItem(LEGACY_THEME_STORAGE_KEY, "dark");

    render(<ThemeProvider>x</ThemeProvider>);

    expect(document.documentElement.dataset.theme).toBe("light");
    expect(localStorage.getItem(LEGACY_THEME_STORAGE_KEY)).toBeNull();
  });

  it("colours the browser and phone status bar to match the theme", () => {
    stubSystemPrefersDark(true);
    document.head.innerHTML = '<meta name="theme-color" content="#f2ede1">';

    render(<ThemeProvider>x</ThemeProvider>);

    expect(document.querySelector('meta[name="theme-color"]')?.getAttribute("content")).toBe("#0b0b0e");
  });

  it("follows the system setting live", () => {
    const system = stubSystemPrefersDark(false);
    render(<ThemeProvider>x</ThemeProvider>);
    expect(document.documentElement.dataset.theme).toBe("light");

    act(() => system.setSystemPrefersDark(true));

    expect(document.documentElement.dataset.theme).toBe("dark");
  });
});
