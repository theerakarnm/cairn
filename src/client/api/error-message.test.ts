import { describe, expect, it } from "vitest";
import { ERROR_CODES, type ErrorCode } from "../../shared/error-codes";
import i18n from "../i18n";
import th from "../i18n/th.json";
import { apiErrorMessage } from "./error-message";
import { ApiRequestError } from "./request-error";

const t = i18n.t;
const apiMessages: Record<string, string> = th.errors.api;

describe("th.json errors.api", () => {
  it.each(ERROR_CODES)("has Thai text for %s", (code) => {
    expect(apiMessages[code]?.trim()).toBeTruthy();
  });
});

describe("apiErrorMessage", () => {
  it("shows the th.json text for a known code, not the server's message", () => {
    const error = new ApiRequestError(401, "INVALID_CREDENTIALS", "server text");
    expect(apiErrorMessage(t, error)).toBe(th.errors.api.INVALID_CREDENTIALS);
  });

  it("shows the server's message for a code th.json does not know", () => {
    const error = new ApiRequestError(400, "NEW_CODE" as ErrorCode, "ข้อความจากเซิร์ฟเวอร์");
    expect(apiErrorMessage(t, error)).toBe("ข้อความจากเซิร์ฟเวอร์");
  });

  it("shows the server's message when there is no code", () => {
    expect(apiErrorMessage(t, new ApiRequestError(502, null, "ข้อความจากเซิร์ฟเวอร์"))).toBe("ข้อความจากเซิร์ฟเวอร์");
  });

  it("shows the generic text when there is no code and no message", () => {
    expect(apiErrorMessage(t, new ApiRequestError(502, null, ""))).toBe(th.errors.generic);
  });

  it("shows the generic text for an error that is not from the API", () => {
    expect(apiErrorMessage(t, new Error("boom"))).toBe(th.errors.generic);
  });

  it("shows the network text when the request never got an answer", () => {
    expect(apiErrorMessage(t, new TypeError("Failed to fetch"))).toBe(th.errors.network);
  });
});
