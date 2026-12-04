import { app } from "../app";
import { testEnv } from "./test-browser";
import { emailOf, sessionCookieOf } from "./users";

type Method = "GET" | "DELETE" | "POST" | "PUT" | "PATCH";

/**
 * Calls the real app as `userId`, with the session cookie createTestUser made for them.
 * The app has one owner, so each request runs with OWNER_EMAIL set to this user's email.
 */
export function apiAs(userId: string) {
  const send = (method: Method, path: string, body?: unknown) =>
    app.request(
      `https://cairn.test${path}`,
      {
        method,
        headers: { Cookie: sessionCookieOf(userId), "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      { ...testEnv, OWNER_EMAIL: emailOf(userId) },
    );

  return {
    get: (path: string) => send("GET", path),
    delete: (path: string, body?: unknown) => send("DELETE", path, body),
    post: (path: string, body?: unknown) => send("POST", path, body),
    put: (path: string, body?: unknown) => send("PUT", path, body),
    patch: (path: string, body?: unknown) => send("PATCH", path, body),
  };
}

/** Reads a JSON response body as T. */
export function bodyOf<T>(response: Response) {
  return response.json<T>();
}
