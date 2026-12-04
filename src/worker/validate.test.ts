import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pushUnsubscribeSchema } from "../shared/schemas/push";
import { handleError } from "./errors";
import type { AppEnv } from "./types";
import { validate } from "./validate";

const THAI_VALIDATION_MESSAGE = "ข้อมูลไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง";

function unsubscribeApp() {
  const app = new Hono<AppEnv>().delete("/api/push/subscribe", validate("json", pushUnsubscribeSchema), (c) =>
    c.json(c.req.valid("json")),
  );
  app.onError(handleError);
  return app;
}

function unsubscribe(body: string) {
  return unsubscribeApp().request("/api/push/subscribe", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body,
  });
}

afterEach(() => vi.restoreAllMocks());

describe("validate", () => {
  it("passes the parsed body to the route", async () => {
    const response = await unsubscribe(JSON.stringify({ endpoint: "https://push.example/send/1" }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ endpoint: "https://push.example/send/1" });
  });

  it("answers an http endpoint with VALIDATION_ERROR in Thai, not Zod's English message", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});

    const response = await unsubscribe(JSON.stringify({ endpoint: "http://push.example/send/1" }));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: { code: "VALIDATION_ERROR", message: THAI_VALIDATION_MESSAGE } });
  });

  it("answers a malformed JSON body with VALIDATION_ERROR too", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});

    const response = await unsubscribe("{not json");

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: { code: "VALIDATION_ERROR", message: THAI_VALIDATION_MESSAGE } });
  });
});
