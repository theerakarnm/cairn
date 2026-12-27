import { type ReactNode, useEffect } from "react";
import { LEGACY_THEME_STORAGE_KEY, resolveTheme, THEME_COLORS } from "./resolve-theme";
import { useSystemPrefersDark } from "./use-system-prefers-dark";

/** Applies the system light or dark setting to <html>. */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const resolvedTheme = resolveTheme(useSystemPrefersDark());

  useEffect(() => {
    try {
      localStorage.removeItem(LEGACY_THEME_STORAGE_KEY);
    } catch {
      // Storage can be blocked (private mode); nothing was saved there then.
    }
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLORS[resolvedTheme]);
  }, [resolvedTheme]);

  return children;
}
