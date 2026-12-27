import { Hono } from "hono";
import { bangkokDayBounds } from "../board/bangkok-day";
import { shapeLanes } from "../board/shape-lanes";
import { createDb } from "../db/client";
import { readLaneRows } from "../db/board";
import { requireSession } from "../middleware/require-session";
import type { SessionEnv } from "../types";

/** The lanes page for the owner: read only, every project. */
export const lanesRoutes = new Hono<SessionEnv>().use(requireSession).get("/", async (c) => {
  const now = Date.now();
  const rows = await readLaneRows(createDb(c.env.DB), { kind: "all" }, bangkokDayBounds(now));
  return c.json(shapeLanes(rows, now));
});
