import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OwnerEmailConfigError } from "./auth/owner";
import { ApiError, handleError, handleNotFound } from "./errors";
import { requestId } from "./middleware/request-id";
import type { AppEnv } from "./types";

function appThatThrows(error: unknown) {
  const app = new Hono<AppEnv>().use(requestId);
  app.get("/api/boom", () => {
    throw error;
  });
  app.get("/api/items/:itemId", () => {
    throw error;
  });
  app.notFound(handleNotFound);
  app.onError(handleError);
  return app;
}

afterEach(() => vi.restoreAllMocks());

describe("error middleware", () => {
  it("turns an ApiError into its status and the shared error shape", async () => {
    const response = await appThatThrows(new ApiError("RATE_LIMITED")).request("/api/boom");

    expect(response.status).toBe(429);
    const body = await response.json<{ error: { code: string; message: string } }>();
    expect(body.error.code).toBe("RATE_LIMITED");
    expect(body.error.message).toMatch(/[\u0E00-\u0E7F]/);
  });

  it("hides unexpected errors behind INTERNAL_ERROR", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await appThatThrows(new Error("secret detail")).request("/api/boom");

    expect(response.status).toBe(500);
    const body = await response.json<{ error: { code: string; message: string } }>();
    expect(body.error.code).toBe("INTERNAL_ERROR");
    expect(body.error.message).not.toContain("secret detail");
  });

  it("logs one structured line with the request id and no personal data", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await appThatThrows(new Error("user@example.com")).request(
      "/api/boom?q=private-search",
      { method: "GET" },
    );

    expect(log).toHaveBeenCalledTimes(1);
    const line = String(log.mock.calls[0]?.[0]);
    expect(JSON.parse(line)).toEqual({
      level: "error",
      requestId: response.headers.get("X-Request-Id"),
      code: "INTERNAL_ERROR",
      route: "/api/boom",
      method: "GET",
      status: 500,
    });
    expect(line).not.toContain("user@example.com");
    expect(line).not.toContain("private-search");
  });

  it("logs the fixed message of an OWNER_EMAIL configuration error and still answers a plain 500", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await appThatThrows(new OwnerEmailConfigError()).request("/api/boom");

    expect(response.status).toBe(500);
    expect((await response.json<{ error: { code: string } }>()).error.code).toBe("INTERNAL_ERROR");
    const line = JSON.parse(String(log.mock.calls[0]?.[0]));
    expect(line.code).toBe("INTERNAL_ERROR");
    expect(line.detail).toContain("OWNER_EMAIL");
  });

  it("logs the route pattern, not the id in the path", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const itemId = "0192f3a4-5b6c-7d8e-9f01-23456789abcd";

    await appThatThrows(new Error("boom")).request(`/api/items/${itemId}`);

    const line = String(log.mock.calls[0]?.[0]);
    expect(JSON.parse(line).route).toBe("/api/items/:itemId");
    expect(line).not.toContain(itemId);
  });

  it("logs a fixed placeholder for an unknown path, so a token in it stays out", async () => {
    const log = vi.spyOn(console, "warn").mockImplementation(() => {});

    const response = await appThatThrows(new Error("boom")).request("/api/reset/secret-token-123");

    expect(response.status).toBe(404);
    const line = String(log.mock.calls[0]?.[0]);
    expect(JSON.parse(line).route).toBe("<unmatched>");
    expect(line).not.toContain("secret-token-123");
  });
});
