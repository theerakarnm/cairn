import { Hono } from "hono";
import { shapeLanePage, shapeProjectPage, shapeTaskPage } from "../board/shape-project";
import { createDb } from "../db/client";
import { readLanePageRows, readProjectPageRows, readTaskPageRows } from "../db/project-page";
import { ApiError } from "../errors";
import { requireSession } from "../middleware/require-session";
import type { SessionEnv } from "../types";

/** The project, lane and task pages for the owner: read only, every project. A project is named by its slug, a lane by its slug or, without one, its id, a task by its id. */
export const projectRoutes = new Hono<SessionEnv>()
  .use(requireSession)
  .get("/:project", async (c) => {
    const rows = await readProjectPageRows(createDb(c.env.DB), { kind: "all" }, c.req.param("project"));
    if (!rows) throw new ApiError("NOT_FOUND");
    return c.json(shapeProjectPage(rows, Date.now()));
  })
  .get("/:project/lanes/:lane", async (c) => {
    const rows = await readLanePageRows(createDb(c.env.DB), { kind: "all" }, { projectSlug: c.req.param("project"), laneKey: c.req.param("lane") });
    if (!rows) throw new ApiError("NOT_FOUND");
    return c.json(shapeLanePage(rows, Date.now()));
  })
  .get("/:project/lanes/:lane/tasks/:task", async (c) => {
    const rows = await readTaskPageRows(createDb(c.env.DB), { kind: "all" }, {
      projectSlug: c.req.param("project"),
      laneKey: c.req.param("lane"),
      taskId: c.req.param("task"),
    });
    if (!rows) throw new ApiError("NOT_FOUND");
    return c.json(shapeTaskPage(rows));
  });
