import { Hono } from "hono";
import { requireSession } from "../middleware/require-session";
import type { SessionEnv } from "../types";

/** The signed-in user: what the client needs on first load. */
export const meRoutes = new Hono<SessionEnv>().use(requireSession).get("/", (c) => {
  const { id, name, email } = c.var.user;
  return c.json({ user: { id, name, email } });
});
