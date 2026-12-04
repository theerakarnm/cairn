import type { TFunction } from "i18next";
import th from "../i18n/th.json";
import { ApiRequestError } from "./request-error";

/** An error code that has its own Thai text at `errors.api.<code>` in th.json. */
type ApiMessageCode = keyof typeof th.errors.api;

function hasApiMessage(code: string): code is ApiMessageCode {
  return Object.hasOwn(th.errors.api, code);
}

/**
 * The Thai text for any failed request: th.json's text for the error code,
 * else the server's own message, else a generic one. No answer at all is a network error.
 */
export function apiErrorMessage(t: TFunction, error: unknown) {
  if (error instanceof TypeError) return t("errors.network");
  if (!(error instanceof ApiRequestError)) return t("errors.generic");
  if (error.code && hasApiMessage(error.code)) return t(`errors.api.${error.code}`);
  return error.message || t("errors.generic");
}
