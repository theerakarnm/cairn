import type { McpServer, StandardSchemaWithJSON } from "@modelcontextprotocol/server";
import type { z } from "zod";
import type { WriterRole } from "../../shared/writer-roles";
import { createBacklogItem, getBacklogItem, writeSpec } from "../db/backlog-items";
import { setChecklist, tickItem } from "../db/checklists";
import type { Db } from "../db/client";
import { clearFlag, raiseFlag } from "../db/flags";
import { createLane, getLane, listLanes } from "../db/lanes";
import { claimLane, checkpoint, closeLane, type LaneRefusal, markWorktreeDeleted, pauseForLimit } from "../db/lane-runs";
import { createProject, getProjectOverview, listProjects } from "../db/projects";
import type { Scope } from "../db/scope";
import { createTask, getTask, type MoveTaskResult, moveTask, updateTask } from "../db/tasks";
import { logError } from "../log";
import { notifyFlagRaised } from "../push/notify-flag";
import { LIST_LANES_LIMIT, MAX_CHECKLIST_ITEMS, TOOL_INPUTS } from "./inputs";
import type { ToolName } from "./permissions";
import { conflict, done, invalidInput, notFound, toCallToolResult, type ToolResult } from "./tool-result";
import { backlogItemView, laneView, projectView, taskView } from "./views";

/** What a tool may touch: the database, the writer's project scope, role and token name, the request id for logs, and `defer` for work that outlives the answer. */
export type ToolContext = {
  env: Env;
  db: Db;
  scope: Scope;
  role: WriterRole;
  holder: string;
  requestId: string;
  defer: (work: Promise<void>) => void;
};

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

function laneRefusal(result: LaneRefusal): ToolResult {
  switch (result.outcome) {
    case "not_found":
      return notFound("lane");
    case "lane_unidentified":
    case "lane_closed":
      return conflict(result.outcome);
    case "paused_usage_limit":
      return conflict("paused_usage_limit", { resume_after: new Date(result.resumeAfter).toISOString() });
    case "runner_busy":
      return conflict("runner_busy", { lane_id: result.laneId, worktree_path: result.worktreePath, holder: result.holder });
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
  create_project: defineTool(
    "Create a project. The slug is unique. repo is the project's GitHub repo as owner/name, stored in lowercase and unique; GitHub webhooks from it move the project's lanes.",
    TOOL_INPUTS.create_project,
    async ({ db }, input) => {
      const result = await createProject(db, { name: input.name, slug: input.slug, ...(input.repo === undefined ? {} : { repo: input.repo }) });
      if (result.outcome === "created") return done({ id: result.id });
      return result.outcome === "slug_taken" ? conflict("A project with this slug already exists") : conflict("repo_taken");
    },
  ),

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

  create_lane: defineTool(
    "Create a lane under a backlog item. The slug and repo name are each one path segment; the branch defaults to the slug.",
    TOOL_INPUTS.create_lane,
    async ({ db, scope }, input) => {
      const result = await createLane(db, scope, Date.now(), {
        backlogItemId: input.backlog_item_id,
        name: input.name,
        slug: input.slug,
        repo: input.repo,
        ...(input.branch === undefined ? {} : { branch: input.branch }),
      });
      if (result.outcome === "created") return done({ id: result.id });
      if (result.outcome === "slug_taken") return conflict("slug_taken", { lane_id: result.laneId });
      return notFound("backlog item");
    },
  ),

  claim_lane: defineTool(
    "Take the machine-wide run lock for a lane and start a run. Call it before creating a worktree or starting a run.",
    TOOL_INPUTS.claim_lane,
    async ({ db, scope, holder }, input) => {
      const result = await claimLane(db, scope, holder, Date.now(), { laneId: input.lane_id, model: input.model, effort: input.effort });
      if (result.outcome !== "claimed") return laneRefusal(result);
      return done({
        worktree_path: result.worktreePath,
        branch: result.branch,
        notes: result.notes,
        last_wip_sha: result.lastWipSha,
        previous_state: result.previousState,
        worktree_expected: result.worktreeExpected,
      });
    },
  ),

  checkpoint: defineTool(
    "Save the last pushed commit, notes, and counts for a lane, and renew the lock. Do not put customer text or secrets in notes. Set end_run to release the lock and leave the lane idle.",
    TOOL_INPUTS.checkpoint,
    async ({ db, scope }, input) => {
      const result = await checkpoint(db, scope, Date.now(), {
        laneId: input.lane_id,
        commitSha: input.commit_sha,
        notes: input.notes,
        dirtyFiles: input.dirty_files,
        unpushedCommits: input.unpushed_commits,
        endRun: input.end_run ?? false,
      });
      return result.outcome === "saved" ? done({ state: result.state }) : laneRefusal(result);
    },
  ),

  pause_for_limit: defineTool(
    "Save a checkpoint and pause the lane for an account usage limit. Do not put customer text or secrets in notes. Send resume_after when the cause is an account usage limit; omitting it pauses only this lane.",
    TOOL_INPUTS.pause_for_limit,
    async ({ db, scope }, input) => {
      const now = Date.now();
      const resumeAfter = input.resume_after === undefined ? null : Date.parse(input.resume_after);
      if (resumeAfter !== null && resumeAfter <= now) return invalidInput("resume_after must be in the future");
      const result = await pauseForLimit(db, scope, now, {
        laneId: input.lane_id,
        commitSha: input.commit_sha,
        notes: input.notes,
        dirtyFiles: input.dirty_files,
        unpushedCommits: input.unpushed_commits,
        resumeAfter,
      });
      if (result.outcome !== "paused") return laneRefusal(result);
      return done({ state: result.state, blocked_until: result.blockedUntil === null ? null : new Date(result.blockedUntil).toISOString() });
    },
  ),

  close_lane: defineTool(
    "Close a lane as merged or dropped and release the lock. Store the pull request link when you have one.",
    TOOL_INPUTS.close_lane,
    async ({ db, scope }, input) => {
      const result = await closeLane(db, scope, Date.now(), {
        laneId: input.lane_id,
        outcome: input.outcome,
        ...(input.pr_url === undefined ? {} : { prUrl: input.pr_url }),
        dirtyFiles: input.dirty_files,
        unpushedCommits: input.unpushed_commits,
      });
      if (result.outcome === "not_found") return notFound("lane");
      if (result.outcome === "lane_closed") return conflict("lane_closed");
      return done({ outcome: result.outcome, state: result.state });
    },
  ),

  worktree_deleted: defineTool(
    "Record that a lane's worktree was deleted. It is refused until the lane is merged or dropped and its last counts are both zero.",
    TOOL_INPUTS.worktree_deleted,
    async ({ db, scope }, input) => {
      const result = await markWorktreeDeleted(db, scope, Date.now(), input.lane_id);
      switch (result.outcome) {
        case "not_found":
          return notFound("lane");
        case "lane_not_closed":
          return conflict("lane_not_closed", { state: result.state });
        case "unpushed_or_dirty":
          return conflict("unpushed_or_dirty");
        default:
          return done({ outcome: result.outcome });
      }
    },
  ),

  create_task: defineTool(
    "Create a task in a lane, with an optional description. It starts in progress.",
    TOOL_INPUTS.create_task,
    async ({ db, scope, role }, input) => {
      const result = await createTask(db, scope, role, {
        laneId: input.lane_id,
        title: input.title,
        description: input.description ?? null,
        chatUrl: input.chat_url,
      });
      return result.outcome === "created" ? done({ id: result.id }) : notFound("lane");
    },
  ),

  update_task: defineTool(
    "Change the title, the description or both of a task, whatever its status. A blank or null description clears it.",
    TOOL_INPUTS.update_task,
    async ({ db, scope, role }, input) => {
      const result = await updateTask(db, scope, role, { taskId: input.task_id, title: input.title, description: input.description });
      return result.outcome === "not_found" ? notFound("task") : done({ outcome: result.outcome });
    },
  ),

  open_pr: defineTool(
    "Move a task from in progress to PR open. Calling it again with a new URL updates the URL.",
    TOOL_INPUTS.open_pr,
    async ({ db, scope, role }, input) => moveResult(await moveTask(db, scope, role, { taskId: input.task_id, move: "open_pr", prUrl: input.pr_url })),
  ),

  finish_task: defineTool("Finish a task that is in progress or has a PR open.", TOOL_INPUTS.finish_task, async ({ db, scope, role }, input) =>
    moveResult(await moveTask(db, scope, role, { taskId: input.task_id, move: "finish" })),
  ),

  cancel_task: defineTool("Cancel a task that is in progress or has a PR open.", TOOL_INPUTS.cancel_task, async ({ db, scope, role }, input) =>
    moveResult(await moveTask(db, scope, role, { taskId: input.task_id, move: "cancel" })),
  ),

  set_checklist: defineTool(
    `Replace the checklist of a task with these items, in order, at most ${MAX_CHECKLIST_ITEMS}. Ticked items must stay with the same text; they keep their id and tick. Every unticked item is replaced by a new one with a new id. Sending the same items in the same order changes nothing.`,
    TOOL_INPUTS.set_checklist,
    async ({ db, scope, role }, input) => {
      const result = await setChecklist(db, scope, role, { taskId: input.task_id, texts: input.items });
      if (result.outcome === "not_found") return notFound("task");
      if (result.outcome === "conflict") return conflict(result.reason);
      return done({ outcome: result.outcome });
    },
  ),

  tick_item: defineTool(
    "Tick a checklist item of a task in the lane whose run lock you hold. A tick cannot be undone. Get item ids from get_task.",
    TOOL_INPUTS.tick_item,
    async ({ db, scope, role, holder }, input) => {
      const result = await tickItem(db, scope, role, holder, Date.now(), { taskId: input.task_id, itemId: input.item_id });
      if (result.outcome === "not_found") return notFound("checklist item");
      if (result.outcome === "not_claimed") return conflict("not_claimed");
      return done({ outcome: result.outcome });
    },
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

  list_lanes: defineTool(
    `List the lanes of a project, newest first. limit defaults to ${LIST_LANES_LIMIT.default} and is at most ${LIST_LANES_LIMIT.max}; truncated is true when the project has more lanes.`,
    TOOL_INPUTS.list_lanes,
    async ({ db, scope }, input) => {
      const listed = await listLanes(db, scope, { projectId: input.project_id, limit: input.limit });
      return listed ? done({ lanes: listed.lanes.map(laneView), truncated: listed.truncated }) : notFound("project");
    },
  ),

  get_lane: defineTool("Get a lane with all its tasks, oldest first, finished ones included.", TOOL_INPUTS.get_lane, async ({ db, scope }, input) => {
    const found = await getLane(db, scope, input.lane_id);
    return found ? done({ lane: laneView(found.lane), tasks: found.tasks.map(taskView) }) : notFound("lane");
  }),

  get_task: defineTool("Get a task with its description, its events oldest first, and its checklist in order.", TOOL_INPUTS.get_task, async ({ db, scope }, input) => {
    const found = await getTask(db, scope, input.task_id);
    if (!found) return notFound("task");
    return done({
      ...taskView(found.task),
      description: found.task.description,
      events: found.events.map((event) => ({ kind: event.kind, at: event.at, actor_role: event.actorRole, note: event.note })),
      checklist: found.checklist.map(({ id, position, text, doneAt, doneByRole }) => ({ id, position, text, done_at: doneAt, done_by_role: doneByRole })),
    });
  }),
};
