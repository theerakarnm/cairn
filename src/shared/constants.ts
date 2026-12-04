export const LIMITS = {
  passwordMinLength: 8,
} as const;

export const THEMES = ["light", "dark", "system"] as const;
export type Theme = (typeof THEMES)[number];
