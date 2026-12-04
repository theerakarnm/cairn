import { Hono } from "hono";
import { shapeBoard } from "../board/shape-board";
import { createDb } from "../db/client";
import { readBoardRows } from "../db/board";
import { requireSession } from "../middleware/require-session";
import type { SessionEnv } from "../types";

/** The board for the owner: read only, and every project. */
export const boardRoutes = new Hono<SessionEnv>().use(requireSession).get("/", async (c) => {
  const rows = await readBoardRows(createDb(c.env.DB), { kind: "all" });
  return c.json(shapeBoard(rows));
});
