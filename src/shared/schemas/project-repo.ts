import { z } from "zod";
import { GITHUB_REPO_PATTERN } from "../github-repo";

/** A GitHub repo as `owner/name`, lowercased before the check, so one repo cannot be linked twice under different cases. */
export const githubRepoSchema = z.string().trim().toLowerCase().regex(GITHUB_REPO_PATTERN);

/** Body of `PUT /api/projects/:project/repo`. A blank repo clears it, the same as null. */
export const setProjectRepoSchema = z.object({
  repo: z.union([z.null(), z.string().trim().length(0).transform(() => null), githubRepoSchema]),
});

export type SetProjectRepoInput = z.input<typeof setProjectRepoSchema>;

/** A project as the settings page lists it: what a token picker needs, and the repo GitHub deliveries come from. */
export type SettingsProject = { id: string; name: string; slug: string; repo: string | null };
