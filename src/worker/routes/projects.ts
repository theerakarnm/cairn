import { Hono } from "hono";
import { type SettingsProject, setProjectRepoSchema } from "../../shared/schemas/project-repo";
import { shapeLanePage, shapeProjectPage, shapeTaskPage } from "../board/shape-project";
import { createDb } from "../db/client";
import { readLanePageRows, readProjectPageRows, readTaskPageRows } from "../db/project-page";
import { setProjectRepo } from "../db/projects";
import { ApiError } from "../errors";
import { requireSession } from "../middleware/require-session";
import type { SessionEnv } from "../types";
import { validate } from "../validate";

/**
 * The project, lane and task pages for the owner, every project, and the one owner setting a project has: its GitHub repo.
 * A project is named by its slug, a lane by its slug or, without one, its id, a task by its id.
 */
export const projectRoutes = new Hono<SessionEnv>()
  .use(requireSession)
  .get("/:project", async (c) => {
    const rows = await readProjectPageRows(createDb(c.env.DB), { kind: "all" }, c.req.param("project"));
    if (!rows) throw new ApiError("NOT_FOUND");
    return c.json(shapeProjectPage(rows, Date.now()));
  })
  .put("/:project/repo", validate("json", setProjectRepoSchema), async (c) => {
    const result = await setProjectRepo(createDb(c.env.DB), c.req.param("project"), c.req.valid("json").repo);
    if (result.outcome === "not_found") throw new ApiError("NOT_FOUND");
    if (result.outcome === "repo_taken") throw new ApiError("CONFLICT");
    return c.json<SettingsProject>(result.project);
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
