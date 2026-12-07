import { z } from "zod";
import { isThreadLink } from "../../shared/chat-link";

const text = (max: number) => z.string().trim().min(1).max(max);
const id = z.string().trim().min(1).max(64);

const isPlainHttps = (value: string) => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.username === "" && url.password === "";
  } catch {
    return false;
  }
};

const httpsUrl = z
  .string()
  .trim()
  .max(2048)
  .refine(isPlainHttps);
const chatUrl = z
  .string()
  .trim()
  .max(2048)
  .refine((value) => isPlainHttps(value) || isThreadLink(value));

const target = z.strictObject({ kind: z.enum(["backlog_item", "task"]), id });

/** Tool arguments by tool name. Unknown arguments are refused. */
export const TOOL_INPUTS = {
  create_project: z.strictObject({
    name: text(100),
    slug: z
      .string()
      .max(64)
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  }),
  create_backlog_item: z.strictObject({ project_id: id, title: text(200), chat_url: chatUrl }),
  write_spec: z.strictObject({ backlog_item_id: id, spec: text(20000) }),
  create_lane: z.strictObject({ backlog_item_id: id, name: text(100) }),
  create_task: z.strictObject({ lane_id: id, title: text(200), chat_url: chatUrl }),
  open_pr: z.strictObject({ task_id: id, pr_url: httpsUrl }),
  finish_task: z.strictObject({ task_id: id }),
  cancel_task: z.strictObject({ task_id: id }),
  raise_flag: z.strictObject({ target, reason: text(500), chat_url: chatUrl }),
  clear_flag: z.strictObject({ target }),
  list_projects: z.strictObject({}),
  get_project: z.strictObject({ project_id: id }),
  get_backlog_item: z.strictObject({ backlog_item_id: id }),
} as const;
