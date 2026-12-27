export type ResolvedTheme = "light" | "dark";

/** The key an older version saved a chosen theme under; the app now only follows the system, so it is removed on start. */
export const LEGACY_THEME_STORAGE_KEY = "cairn-theme";

/** Browser UI / status bar colour per theme: --paper and --stock-night in tokens.css. */
export const THEME_COLORS: Record<ResolvedTheme, string> = {
  light: "#f2ede1",
  dark: "#0b0b0e",
};

export function resolveTheme(systemPrefersDark: boolean): ResolvedTheme {
  return systemPrefersDark ? "dark" : "light";
}
