import { z } from "zod";
import { GITHUB_REPO_PATTERN } from "../../shared/github-repo";
import { isHttpsLink, isThreadLink, MAX_LINK_LENGTH } from "../../shared/links";

const text = (max: number) => z.string().trim().min(1).max(max);
const id = z.string().trim().min(1).max(64);

// One path segment, so a slug or repo name cannot leave ~/wt.
const pathSegment = z
  .string()
  .max(64)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const branch = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .refine((value) => !value.includes("..") && !value.includes(" ") && !value.startsWith("/") && !value.endsWith("/"));
// Lowercase before the check, so one repo cannot be linked twice under different cases.
const githubRepo = z.string().trim().toLowerCase().regex(GITHUB_REPO_PATTERN);
const count = z.number().int().min(0);
const notes = z.string().max(4000);
const commitSha = z.string().regex(/^[0-9a-f]{7,64}$/i);

const link = z.string().trim().max(MAX_LINK_LENGTH);
const httpsUrl = link.refine(isHttpsLink);
const chatUrl = link.refine((value) => isHttpsLink(value) || isThreadLink(value));

// A blank description clears it, the same as null.
const description = z
  .string()
  .trim()
  .max(10000)
  .transform((value) => value || null)
  .nullable();

const target = z.strictObject({ kind: z.enum(["backlog_item", "task"]), id });

const wip = { commit_sha: commitSha, notes, dirty_files: count, unpushed_commits: count };

/** The most items one task's checklist may hold. */
export const MAX_CHECKLIST_ITEMS = 30;

/** How many lanes one list_lanes call returns: the default and the most a bot may ask for. */
export const LIST_LANES_LIMIT = { default: 50, max: 200 } as const;

/** Tool arguments by tool name. Unknown arguments are refused. */
export const TOOL_INPUTS = {
  create_project: z.strictObject({ name: text(100), slug: pathSegment, repo: githubRepo.optional() }),
  create_backlog_item: z.strictObject({ project_id: id, title: text(200), chat_url: chatUrl }),
  write_spec: z.strictObject({ backlog_item_id: id, spec: text(20000) }),
  create_lane: z.strictObject({ backlog_item_id: id, name: text(100), slug: pathSegment, repo: pathSegment, branch: branch.optional() }),
  claim_lane: z.strictObject({ lane_id: id, model: text(64), effort: text(32) }),
  checkpoint: z.strictObject({ lane_id: id, ...wip, end_run: z.boolean().optional() }),
  pause_for_limit: z.strictObject({ lane_id: id, ...wip, resume_after: z.iso.datetime({ offset: true }).optional() }),
  close_lane: z.strictObject({
    lane_id: id,
    outcome: z.enum(["merged", "dropped"]),
    pr_url: httpsUrl.optional(),
    dirty_files: count,
    unpushed_commits: count,
  }),
  worktree_deleted: z.strictObject({ lane_id: id }),
  create_task: z.strictObject({ lane_id: id, title: text(200), chat_url: chatUrl, description: description.optional() }),
  update_task: z
    .strictObject({ task_id: id, title: text(200).optional(), description: description.optional() })
    .refine((input) => input.title !== undefined || input.description !== undefined, "Send title, description or both"),
  open_pr: z.strictObject({ task_id: id, pr_url: httpsUrl }),
  finish_task: z.strictObject({ task_id: id }),
  cancel_task: z.strictObject({ task_id: id }),
  set_checklist: z.strictObject({ task_id: id, items: z.array(text(200)).max(MAX_CHECKLIST_ITEMS) }),
  tick_item: z.strictObject({ task_id: id, item_id: id }),
  raise_flag: z.strictObject({ target, reason: text(500), chat_url: chatUrl }),
  clear_flag: z.strictObject({ target }),
  list_projects: z.strictObject({}),
  get_project: z.strictObject({ project_id: id }),
  get_backlog_item: z.strictObject({ backlog_item_id: id }),
  list_lanes: z.strictObject({ project_id: id, limit: z.number().int().min(1).max(LIST_LANES_LIMIT.max).default(LIST_LANES_LIMIT.default) }),
  get_lane: z.strictObject({ lane_id: id }),
  get_task: z.strictObject({ task_id: id }),
} as const;
