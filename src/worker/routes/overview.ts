import { Hono } from "hono";
import { bangkokLastDays } from "../board/bangkok-day";
import { DONE_RECENT_DAYS, shapeOverview } from "../board/shape-overview";
import { createDb } from "../db/client";
import { readOverviewRows } from "../db/overview";
import { requireSession } from "../middleware/require-session";
import type { SessionEnv } from "../types";

/** The overview for the owner: read only, every project. */
export const overviewRoutes = new Hono<SessionEnv>().use(requireSession).get("/", async (c) => {
  const now = Date.now();
  const rows = await readOverviewRows(createDb(c.env.DB), { kind: "all" }, bangkokLastDays(now, DONE_RECENT_DAYS).start);
  return c.json(shapeOverview(rows, now));
});
