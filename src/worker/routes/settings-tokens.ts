import { Hono } from "hono";
import { type IssueWriterTokenResult, issueWriterTokenSchema, setWriterTokenProjectsSchema } from "../../shared/schemas/writer-tokens";
import { isBoundRole } from "../../shared/writer-roles";
import { createDb, type Db } from "../db/client";
import { createWriterTokenRow, listWriterTokens, readWriterToken, replaceTokenProjects, revokeWriterTokenById } from "../db/writer-token-admin";
import { ApiError } from "../errors";
import { generateToken, hashToken } from "../mcp/token";
import { requireSession } from "../middleware/require-session";
import type { SessionEnv } from "../types";
import { validate } from "../validate";

async function viewOf(db: Db, id: string) {
  const token = await readWriterToken(db, id);
  if (!token) throw new ApiError("NOT_FOUND");
  return token;
}

/** The owner issues, binds and revokes writer tokens here. The same rules as `bun run writer-token`, see docs/MCP.md. */
export const settingsTokenRoutes = new Hono<SessionEnv>()
  .use(requireSession)

  .get("/", async (c) => c.json(await listWriterTokens(createDb(c.env.DB))))

  .post("/", validate("json", issueWriterTokenSchema), async (c) => {
    const db = createDb(c.env.DB);
    const { name, role, projectIds } = c.req.valid("json");
    const plainToken = generateToken();
    const created = await createWriterTokenRow(db, { name, role, projectIds, tokenHash: await hashToken(plainToken) });
    if (created.outcome === "unknown_projects") throw new ApiError("VALIDATION_ERROR");
    if (created.outcome === "name_taken") throw new ApiError("CONFLICT");

    const warning = isBoundRole(role) && projectIds.length === 0 ? "unbound" : null;
    // The plain token is in this body only, so no cache may keep it.
    c.header("Cache-Control", "no-store");
    return c.json<IssueWriterTokenResult>({ token: await viewOf(db, created.id), plainToken, warning }, 201);
  })

  .put("/:id/projects", validate("json", setWriterTokenProjectsSchema), async (c) => {
    const db = createDb(c.env.DB);
    const replaced = await replaceTokenProjects(db, c.req.param("id"), c.req.valid("json").projectIds);
    if (replaced.outcome === "not_found") throw new ApiError("NOT_FOUND");
    if (replaced.outcome !== "replaced") throw new ApiError("VALIDATION_ERROR");
    return c.json(await viewOf(db, c.req.param("id")));
  })

  .post("/:id/revoke", async (c) => {
    const db = createDb(c.env.DB);
    const revoked = await revokeWriterTokenById(db, c.req.param("id"));
    if (revoked.outcome === "not_found") throw new ApiError("NOT_FOUND");
    if (revoked.outcome === "already_revoked") throw new ApiError("CONFLICT");
    return c.json(await viewOf(db, c.req.param("id")));
  });
