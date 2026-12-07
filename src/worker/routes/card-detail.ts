import { Hono } from "hono";
import { validate, version } from "uuid";
import { readItemDetail, readTaskDetail } from "../db/card-detail";
import { createDb } from "../db/client";
import { ApiError } from "../errors";
import { requireSession } from "../middleware/require-session";
import type { SessionEnv } from "../types";

/** The board writes only uuid v7 ids. Any other shape is refused before the database is asked, so it is a 404 and never a 500. */
function isCardId(id: string) {
  return validate(id) && version(id) === 7;
}

/** The owner's read scope, the same one the board route uses. */
const OWNER_SCOPE = { kind: "all" } as const;

/** One backlog item, for its read-only detail page. */
export const itemDetailRoutes = new Hono<SessionEnv>().use(requireSession).get("/:id", async (c) => {
  const id = c.req.param("id");
  if (!isCardId(id)) throw new ApiError("NOT_FOUND");
  const detail = await readItemDetail(createDb(c.env.DB), OWNER_SCOPE, id);
  if (!detail) throw new ApiError("NOT_FOUND");
  return c.json(detail);
});

/** One task, for its read-only detail page. */
export const taskDetailRoutes = new Hono<SessionEnv>().use(requireSession).get("/:id", async (c) => {
  const id = c.req.param("id");
  if (!isCardId(id)) throw new ApiError("NOT_FOUND");
  const detail = await readTaskDetail(createDb(c.env.DB), OWNER_SCOPE, id);
  if (!detail) throw new ApiError("NOT_FOUND");
  return c.json(detail);
});
