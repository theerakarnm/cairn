import { Hono } from "hono";
import { findUserSettings } from "../db/user-settings";
import { ApiError } from "../errors";
import { requireSession } from "../middleware/require-session";
import type { SessionEnv } from "../types";
import { avatarRoutes } from "./avatar";

/** The signed-in user and their settings: what the client needs on first load. Also the profile photo routes. */
export const meRoutes = new Hono<SessionEnv>().use(requireSession).get("/", async (c) => {
  const { id, name, email, image } = c.var.user;
  const settings = await findUserSettings(c.env.DB, id);
  if (!settings) throw new ApiError("NOT_FOUND");

  return c.json({
    user: {
      id,
      name,
      email,
      image: image ?? null,
    },
    settings,
  });
}).route("/avatar", avatarRoutes);
