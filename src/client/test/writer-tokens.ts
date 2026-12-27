import type { SettingsProject } from "../../shared/schemas/project-repo";
import type { WriterTokenList, WriterTokenProject, WriterTokenView } from "../../shared/schemas/writer-tokens";
import { answer } from "./fake-api";

export const tokenProject = (id: string, over: Partial<WriterTokenProject> = {}): WriterTokenProject => ({ id, name: `Project ${id}`, slug: `project-${id}`, ...over });

/** A project as the settings list gives it: no repo unless told otherwise. */
export const settingsProject = (id: string, over: Partial<SettingsProject> = {}): SettingsProject => ({ ...tokenProject(id), repo: null, ...over });

/** A writer token as the list shows it: an engineer bound to no project unless told otherwise. */
export const token = (id: string, over: Partial<WriterTokenView> = {}): WriterTokenView => ({
  id,
  name: `bot-${id}`,
  role: "engineer",
  projects: [],
  createdAt: 1_700_000_000_000,
  revokedAt: null,
  ...over,
});

/** A plain token in the real shape, built at run time so no token-like literal sits in the source. */
export const fakePlainToken = (fill = "x") => `cairn_${fill.repeat(43)}`;

export function tokenList(list: Partial<WriterTokenList> = {}): WriterTokenList {
  return { active: [], revoked: [], projects: [], ...list };
}

/** What `GET /api/settings/tokens` answers from now on. */
export function answerTokens(list: Partial<WriterTokenList> = {}) {
  answer("GET /api/settings/tokens", tokenList(list));
}
