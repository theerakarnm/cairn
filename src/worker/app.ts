import { Hono } from "hono";
import { authRoutes } from "./auth/auth-routes";
import { handleError, handleNotFound } from "./errors";
import { requestId } from "./middleware/request-id";
import { securityHeaders } from "./middleware/security-headers";
import { boardRoutes } from "./routes/board";
import { configRoutes } from "./routes/config";
import { githubRoutes } from "./routes/github";
import { lanesRoutes } from "./routes/lanes";
import { healthRoutes } from "./routes/health";
import { mcpRoutes } from "./routes/mcp";
import { meRoutes } from "./routes/me";
import { overviewRoutes } from "./routes/overview";
import { projectRoutes } from "./routes/projects";
import { pushRoutes } from "./routes/push";
import { settingsTokenRoutes } from "./routes/settings-tokens";
import type { AppEnv } from "./types";

// Only /api/* reaches the Worker; everything else is a static asset (see wrangler.jsonc).
export const app = new Hono<AppEnv>()
  .use(requestId)
  .use(securityHeaders)
  .route("/api/health", healthRoutes)
  .route("/api/config", configRoutes)
  .route("/api/auth", authRoutes)
  .route("/api/board", boardRoutes)
  .route("/api/github", githubRoutes)
  .route("/api/lanes", lanesRoutes)
  .route("/api/mcp", mcpRoutes)
  .route("/api/me", meRoutes)
  .route("/api/overview", overviewRoutes)
  .route("/api/projects", projectRoutes)
  .route("/api/push", pushRoutes)
  .route("/api/settings/tokens", settingsTokenRoutes);

app.notFound(handleNotFound);
app.onError(handleError);

/** Used by the Hono RPC client (`hc<AppType>`) for end-to-end types. */
export type AppType = typeof app;
