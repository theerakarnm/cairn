import type { McpServer, StandardSchemaWithJSON } from "@modelcontextprotocol/server";
import type { z } from "zod";
import { createBacklogItem, getBacklogItem, writeSpec } from "../db/backlog-items";
import type { Db } from "../db/client";
import { clearFlag, raiseFlag } from "../db/flags";
import { createLane } from "../db/lanes";
import { createProject, getProjectOverview, listProjects } from "../db/projects";
import type { Scope } from "../db/scope";
import { createTask, type MoveTaskResult, moveTask } from "../db/tasks";
import { logError } from "../log";
import { notifyFlagRaised } from "../push/notify-flag";
import { TOOL_INPUTS } from "./inputs";
import type { ToolName } from "./permissions";
import { conflict, done, notFound, toCallToolResult, type ToolResult } from "./tool-result";
import { backlogItemView, laneView, projectView, taskView } from "./views";

/** What a tool may touch: the database, the writer's project scope, the request id for logs, and `defer` for work that outlives the answer. */
export type ToolContext = { env: Env; db: Db; scope: Scope; requestId: string; defer: (work: Promise<void>) => void };

type Register = (server: McpServer, name: ToolName, context: ToolContext) => void;

function defineTool<Schema extends z.ZodType & StandardSchemaWithJSON>(
  description: string,
  input: Schema,
  run: (context: ToolContext, input: z.output<Schema>) => Promise<ToolResult>,
): Register {
  return (server, name, context) => {
    // The SDK has already validated the arguments; parsing again only recovers their static type.
    server.registerTool<StandardSchemaWithJSON, StandardSchemaWithJSON>(name, { description, inputSchema: input }, async (args) =>
      toCallToolResult(await guarded(name, context, () => run(context, input.parse(args)))),
    );
  };
}

/** The SDK would send an unexpected error's own message to the bot, so it is logged and replaced. */
async function guarded(name: ToolName, { requestId }: ToolContext, run: () => Promise<ToolResult>): Promise<ToolResult> {
  try {
    return await run();
  } catch {
    logError({ level: "error", requestId, code: "INTERNAL_ERROR", route: "/api/mcp", method: "POST", status: 500, detail: `tool ${name} failed` });
    return { ok: false, code: "internal_error", message: "Internal error" };
  }
}

function moveResult(result: MoveTaskResult): ToolResult {
  switch (result.outcome) {
    case "not_found":
      return notFound("task");
    case "conflict":
      return conflict(`Task is already ${result.status}`);
    default:
      return done({ outcome: result.outcome });
  }
}

export const TOOLS: Record<ToolName, Register> = {
  create_project: defineTool("Create a project. The slug is unique.", TOOL_INPUTS.create_project, async ({ db }, input) => {
    const result = await createProject(db, input);
    return result.outcome === "created" ? done({ id: result.id }) : conflict("A project with this slug already exists");
  }),

  create_backlog_item: defineTool(
    "Create a backlog item in a project. It starts in the queue column.",
    TOOL_INPUTS.create_backlog_item,
    async ({ db, scope }, input) => {
      const result = await createBacklogItem(db, scope, { projectId: input.project_id, title: input.title, chatUrl: input.chat_url });
      return result.outcome === "created" ? done({ id: result.id }) : notFound("project");
    },
  ),

  write_spec: defineTool(
    "Write the spec text of a backlog item and move it from queue to spec.",
    TOOL_INPUTS.write_spec,
    async ({ db, scope }, input) => {
      const result = await writeSpec(db, scope, { backlogItemId: input.backlog_item_id, spec: input.spec });
      return result.outcome === "written" ? done({ column: result.column }) : notFound("backlog item");
    },
  ),

  create_lane: defineTool("Create a lane under a backlog item.", TOOL_INPUTS.create_lane, async ({ db, scope }, input) => {
    const result = await createLane(db, scope, { backlogItemId: input.backlog_item_id, name: input.name });
    return result.outcome === "created" ? done({ id: result.id }) : notFound("backlog item");
  }),

  create_task: defineTool("Create a task in a lane. It starts in progress.", TOOL_INPUTS.create_task, async ({ db, scope }, input) => {
    const result = await createTask(db, scope, { laneId: input.lane_id, title: input.title, chatUrl: input.chat_url });
    return result.outcome === "created" ? done({ id: result.id }) : notFound("lane");
  }),

  open_pr: defineTool(
    "Move a task from in progress to PR open. Calling it again with a new URL updates the URL.",
    TOOL_INPUTS.open_pr,
    async ({ db, scope }, input) => moveResult(await moveTask(db, scope, { taskId: input.task_id, move: "open_pr", prUrl: input.pr_url })),
  ),

  finish_task: defineTool("Finish a task that is in progress or has a PR open.", TOOL_INPUTS.finish_task, async ({ db, scope }, input) =>
    moveResult(await moveTask(db, scope, { taskId: input.task_id, move: "finish" })),
  ),

  cancel_task: defineTool("Cancel a task that is in progress or has a PR open.", TOOL_INPUTS.cancel_task, async ({ db, scope }, input) =>
    moveResult(await moveTask(db, scope, { taskId: input.task_id, move: "cancel" })),
  ),

  raise_flag: defineTool(
    "Flag a backlog item or task as waiting on the owner. A flag that is already up is left as it is.",
    TOOL_INPUTS.raise_flag,
    async ({ env, db, scope, requestId, defer }, input) => {
      const result = await raiseFlag(db, scope, input.target, { reason: input.reason, chatUrl: input.chat_url });
      if (result.outcome === "not_found") return notFound(input.target.kind);
      // Only the writer that raised the flag pushes, and the bot does not wait for the push service.
      if (result.outcome === "raised") defer(notifyFlagRaised(env, db, requestId, { title: result.title, reason: input.reason }));
      return done({ outcome: result.outcome });
    },
  ),

  clear_flag: defineTool("Clear the flag of a backlog item or task.", TOOL_INPUTS.clear_flag, async ({ db, scope }, input) => {
    const result = await clearFlag(db, scope, input.target);
    return result.outcome === "not_found" ? notFound(input.target.kind) : done({ outcome: result.outcome });
  }),

  list_projects: defineTool("List the projects you may use.", TOOL_INPUTS.list_projects, async ({ db, scope }) =>
    done({ projects: (await listProjects(db, scope)).map(projectView) }),
  ),

  get_project: defineTool(
    "Get a project with its backlog items (without spec text), lanes, and the tasks that are open or flagged.",
    TOOL_INPUTS.get_project,
    async ({ db, scope }, input) => {
      const overview = await getProjectOverview(db, scope, input.project_id);
      if (!overview) return notFound("project");
      return done({
        project: projectView(overview.project),
        backlog_items: overview.backlogItems.map((item) => ({ ...backlogItemView(item), has_spec: item.hasSpec })),
        lanes: overview.lanes.map(laneView),
        tasks: overview.tasks.map(taskView),
      });
    },
  ),

  get_backlog_item: defineTool("Get a backlog item with its spec text.", TOOL_INPUTS.get_backlog_item, async ({ db, scope }, input) => {
    const item = await getBacklogItem(db, scope, input.backlog_item_id);
    return item ? done({ ...backlogItemView(item), spec: item.spec }) : notFound("backlog item");
  }),
};
