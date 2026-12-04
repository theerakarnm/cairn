export const ERROR_CODES = [
  "VALIDATION_ERROR",
  "UNAUTHORIZED",
  "FORBIDDEN",
  "NOT_FOUND",
  "RATE_LIMITED",
  "TURNSTILE_FAILED",
  "INVALID_CREDENTIALS",
  "WRONG_PASSWORD",
  "EMAIL_NOT_VERIFIED",
  "EMAIL_TAKEN",
  "INVALID_TOKEN",
  "INTERNAL_ERROR",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

/** The one JSON shape every API error uses. */
export type ApiErrorBody = {
  error: { code: ErrorCode; message: string };
};
