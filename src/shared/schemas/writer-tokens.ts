import { z } from "zod";
import type { SettingsProject } from "./project-repo";
import { isBoundRole, WRITER_ROLES, WRITER_TOKEN_NAME_PATTERN, type WriterRole } from "../writer-roles";

const MAX_PROJECTS = 200;

// A repeated id is harmless, so it is dropped instead of refused.
const projectIdsSchema = z
  .array(z.string().min(1).max(64))
  .max(MAX_PROJECTS)
  .transform((ids) => [...new Set(ids)]);

/** Body of `POST /api/settings/tokens`. Only a coordinator or engineer may be given projects. */
export const issueWriterTokenSchema = z
  .object({
    name: z.string().regex(WRITER_TOKEN_NAME_PATTERN),
    role: z.enum(WRITER_ROLES),
    projectIds: projectIdsSchema,
  })
  .refine((input) => input.projectIds.length === 0 || isBoundRole(input.role), { path: ["projectIds"] });

/** Body of `PUT /api/settings/tokens/:id/projects`: the full new list, not a change to it. */
export const setWriterTokenProjectsSchema = z.object({ projectIds: projectIdsSchema });

export type IssueWriterTokenInput = z.infer<typeof issueWriterTokenSchema>;
export type SetWriterTokenProjectsInput = z.infer<typeof setWriterTokenProjectsSchema>;

export type WriterTokenProject = { id: string; name: string; slug: string };

/** A token as the owner sees it. A front desk or BA token sees every project, shown as "all". Its hash is never sent. */
export type WriterTokenView = {
  id: string;
  name: string;
  role: WriterRole;
  projects: WriterTokenProject[] | "all";
  createdAt: number;
  revokedAt: number | null;
};

export type WriterTokenList = { active: WriterTokenView[]; revoked: WriterTokenView[]; projects: SettingsProject[] };

/** `plainToken` is shown once and cannot be read again. "unbound" marks a coordinator or engineer with no projects yet. */
export type IssueWriterTokenResult = { token: WriterTokenView; plainToken: string; warning: "unbound" | null };
