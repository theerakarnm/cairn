import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { routePath } from "hono/route";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiErrorBody, ErrorCode } from "../shared/error-codes";
import { logError } from "./log";
import type { AppEnv } from "./types";

const ERRORS: Record<ErrorCode, { status: ContentfulStatusCode; message: string }> = {
  VALIDATION_ERROR: { status: 400, message: "ข้อมูลไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง" },
  UNAUTHORIZED: { status: 401, message: "กรุณาเข้าสู่ระบบก่อน" },
  FORBIDDEN: { status: 403, message: "คุณไม่มีสิทธิ์เข้าถึงข้อมูลนี้" },
  NOT_FOUND: { status: 404, message: "ไม่พบข้อมูลที่ต้องการ" },
  CONFLICT: { status: 409, message: "ข้อมูลขัดแย้งกับที่มีอยู่ กรุณาตรวจสอบอีกครั้ง" },
  PAYLOAD_TOO_LARGE: { status: 413, message: "ข้อมูลที่ส่งมามีขนาดใหญ่เกินไป" },
  RATE_LIMITED: { status: 429, message: "ส่งคำขอถี่เกินไป กรุณารอสักครู่แล้วลองใหม่" },
  TURNSTILE_FAILED: { status: 400, message: "ยืนยันว่าไม่ใช่บอทไม่สำเร็จ กรุณาลองใหม่อีกครั้ง" },
  INVALID_CREDENTIALS: { status: 401, message: "อีเมลหรือรหัสผ่านไม่ถูกต้อง ลองอีกครั้งหรือรีเซ็ตรหัสผ่าน" },
  INVALID_TOKEN: { status: 400, message: "ลิงก์นี้หมดอายุหรือถูกใช้ไปแล้ว กรุณาขอลิงก์ใหม่" },
  INTERNAL_ERROR: { status: 500, message: "เกิดข้อผิดพลาด กรุณาลองใหม่อีกครั้ง" },
};

/** A setting the Worker needs is missing or wrong: a 500, not the caller's fault. The message names the setting, never its value, so it is logged. */
export class ConfigError extends Error {}

/** Throw this from any route to answer with the shared error shape. */
export class ApiError extends Error {
  /** `responseMessage` replaces the Thai text for callers that are not a browser, such as bots. */
  constructor(
    readonly code: ErrorCode,
    readonly responseMessage?: string,
  ) {
    super(code);
  }
}

/** Logged instead of the raw path when no route matched: the path itself may hold a token. */
const UNMATCHED_ROUTE = "<unmatched>";

function errorResponse(c: Context<AppEnv>, code: ErrorCode, route: string, detail?: string, messageOverride?: string) {
  const { status, message: defaultMessage } = ERRORS[code];
  const message = messageOverride ?? defaultMessage;
  logError({
    level: status >= 500 ? "error" : "warn",
    requestId: c.get("requestId"),
    code,
    route,
    method: c.req.method,
    status,
    ...(detail && { detail }),
  });
  return c.json<ApiErrorBody>({ error: { code, message } }, status);
}

function errorCodeFor(error: Error): ErrorCode {
  if (error instanceof ApiError) return error.code;
  // Hono's own 400s, e.g. a malformed JSON body in the validator.
  if (error instanceof HTTPException && error.status === 400) return "VALIDATION_ERROR";
  return "INTERNAL_ERROR";
}

export function handleError(error: Error, c: Context<AppEnv>) {
  // The pattern of the route that threw, e.g. "/api/push/subscribe", never the ids in the real path.
  const detail = error instanceof ConfigError ? error.message : undefined;
  const messageOverride = error instanceof ApiError ? error.responseMessage : undefined;
  return errorResponse(c, errorCodeFor(error), routePath(c), detail, messageOverride);
}

export function handleNotFound(c: Context<AppEnv>) {
  return errorResponse(c, "NOT_FOUND", UNMATCHED_ROUTE);
}
