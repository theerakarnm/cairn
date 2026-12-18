import { sql } from "drizzle-orm";
import { check, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { EVENT_ACTOR_ROLES, WRITER_ROLES } from "../../shared/writer-roles";
import { user } from "./auth-schema";
import { LANE_STATES, RUN_END_REASONS } from "./lane-states";
import { TASK_EVENT_KINDS, TASK_STATUSES } from "./task-moves";

export * from "./auth-schema";

// App tables. Timestamps are UTC epoch milliseconds set by the server.

export const pushSubscriptions = sqliteTable(
  "push_subscriptions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull().unique(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    createdAt: integer("created_at", { mode: "number" }).notNull(),
  },
  (table) => [index("push_subscriptions_user_idx").on(table.userId)],
);

export const projects = sqliteTable("projects", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  createdAt: integer("created_at", { mode: "number" }).notNull(),
  // The GitHub repo as lowercase `owner/name`, so webhook deliveries find their project. Null until the owner links one.
  repo: text("repo").unique(),
});

export const backlogItems = sqliteTable(
  "backlog_items",
  {
    id: text("id").primaryKey(),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id),
    title: text("title").notNull(),
    spec: text("spec"),
    column: text("column", { enum: ["queue", "spec"] }).notNull(),
    chatUrl: text("chat_url").notNull(),
    flagReason: text("flag_reason"),
    flagChatUrl: text("flag_chat_url"),
    flagRaisedAt: integer("flag_raised_at", { mode: "number" }),
    movedAt: integer("moved_at", { mode: "number" }).notNull(),
    createdAt: integer("created_at", { mode: "number" }).notNull(),
  },
  (table) => [
    index("backlog_items_project_idx").on(table.projectId),
    check("backlog_items_column_check", sql`${table.column} IN ('queue', 'spec')`),
    check(
      "backlog_items_flag_check",
      sql`(${table.flagReason} IS NULL) = (${table.flagChatUrl} IS NULL) AND (${table.flagReason} IS NULL) = (${table.flagRaisedAt} IS NULL)`,
    ),
  ],
);

export const lanes = sqliteTable(
  "lanes",
  {
    id: text("id").primaryKey(),
    backlogItemId: text("backlog_item_id")
      .notNull()
      .references(() => backlogItems.id),
    // Copied from the backlog item by the server, so project scoping never needs a join.
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id),
    name: text("name").notNull(),
    createdAt: integer("created_at", { mode: "number" }).notNull(),
    // Worktree facts, nullable so a lane created before this change stays valid.
    slug: text("slug"),
    repo: text("repo"),
    branch: text("branch"),
    worktreePath: text("worktree_path"),
    state: text("state", { enum: LANE_STATES }),
    stateAt: integer("state_at", { mode: "number" }),
    lastWipSha: text("last_wip_sha"),
    lastWipAt: integer("last_wip_at", { mode: "number" }),
    dirtyFiles: integer("dirty_files", { mode: "number" }),
    unpushedCommits: integer("unpushed_commits", { mode: "number" }),
    notes: text("notes"),
    model: text("model"),
    effort: text("effort"),
    attempts: integer("attempts", { mode: "number" }),
    prUrl: text("pr_url"),
    worktreeDeletedAt: integer("worktree_deleted_at", { mode: "number" }),
  },
  (table) => [
    index("lanes_backlog_item_idx").on(table.backlogItemId),
    index("lanes_project_idx").on(table.projectId),
    uniqueIndex("lanes_project_slug_unique")
      .on(table.projectId, table.slug)
      .where(sql`${table.slug} IS NOT NULL`),
    // A GitHub delivery finds its lane by repo and branch.
    index("lanes_repo_branch_idx").on(table.repo, table.branch),
  ],
);

// One row, id = 1, is the machine-wide run lock. It is created by the first upsert.
export const runner = sqliteTable(
  "runner",
  {
    id: integer("id").primaryKey(),
    laneId: text("lane_id"),
    holder: text("holder"),
    leaseExpiresAt: integer("lease_expires_at", { mode: "number" }),
    blockedUntil: integer("blocked_until", { mode: "number" }),
    blockedReason: text("blocked_reason"),
  },
  (table) => [check("runner_single_row_check", sql`${table.id} = 1`)],
);

// One row per lane run, written in the same batch as the claim or the end it records. An open row has no end.
export const laneRunLog = sqliteTable(
  "lane_run_log",
  {
    id: text("id").primaryKey(),
    laneId: text("lane_id")
      .notNull()
      .references(() => lanes.id),
    startedAt: integer("started_at", { mode: "number" }).notNull(),
    endedAt: integer("ended_at", { mode: "number" }),
    endReason: text("end_reason", { enum: RUN_END_REASONS }),
    model: text("model"),
    attempt: integer("attempt", { mode: "number" }),
  },
  (table) => [index("lane_run_log_lane_ended_idx").on(table.laneId, table.endedAt), index("lane_run_log_started_idx").on(table.startedAt)],
);

export const tasks = sqliteTable(
  "tasks",
  {
    id: text("id").primaryKey(),
    laneId: text("lane_id")
      .notNull()
      .references(() => lanes.id),
    // Copied from the lane by the server, so project scoping never needs a join.
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id),
    title: text("title").notNull(),
    description: text("description"),
    status: text("status", { enum: TASK_STATUSES }).notNull(),
    prUrl: text("pr_url"),
    finishedAt: integer("finished_at", { mode: "number" }),
    chatUrl: text("chat_url").notNull(),
    flagReason: text("flag_reason"),
    flagChatUrl: text("flag_chat_url"),
    flagRaisedAt: integer("flag_raised_at", { mode: "number" }),
    movedAt: integer("moved_at", { mode: "number" }).notNull(),
    createdAt: integer("created_at", { mode: "number" }).notNull(),
    // Bumped by every checklist write, so a replace that read an older checklist changes nothing.
    checklistRev: integer("checklist_rev", { mode: "number" }).notNull().default(0),
  },
  (table) => [
    index("tasks_lane_idx").on(table.laneId),
    index("tasks_project_idx").on(table.projectId),
    check("tasks_status_check", sql`${table.status} IN (${sql.raw(TASK_STATUSES.map((status) => `'${status}'`).join(", "))})`),
    check(
      "tasks_flag_check",
      sql`(${table.flagReason} IS NULL) = (${table.flagChatUrl} IS NULL) AND (${table.flagReason} IS NULL) = (${table.flagRaisedAt} IS NULL)`,
    ),
    check("tasks_finished_check", sql`(${table.finishedAt} IS NOT NULL) = (${table.status} IN ('done', 'cancelled'))`),
  ],
);

// What happened to a task, written in the same batch as the change itself. No CHECK on kind or actor_role: the writers validate them.
export const taskEvents = sqliteTable(
  "task_events",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id),
    kind: text("kind", { enum: TASK_EVENT_KINDS }).notNull(),
    at: integer("at", { mode: "number" }).notNull(),
    actorRole: text("actor_role", { enum: EVENT_ACTOR_ROLES }).notNull(),
    note: text("note"),
  },
  (table) => [index("task_events_task_at_idx").on(table.taskId, table.at)],
);

// One row per GitHub webhook delivery the board took in, so a redelivery writes nothing. Rows older than 30 days are pruned.
export const githubDeliveries = sqliteTable("github_deliveries", {
  id: text("id").primaryKey(),
  receivedAt: integer("received_at", { mode: "number" }).notNull(),
  outcome: text("outcome", { enum: ["applied", "ignored"] }).notNull(),
  // Why an ignored delivery wrote nothing to the board; null when it was applied.
  reason: text("reason"),
});

// A task's checklist, in position order. Only the coordinator adds or removes items; a tick is never undone.
export const taskChecklistItems = sqliteTable(
  "task_checklist_items",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id")
      .notNull()
      .references(() => tasks.id),
    position: integer("position", { mode: "number" }).notNull(),
    text: text("text").notNull(),
    doneAt: integer("done_at", { mode: "number" }),
    doneByRole: text("done_by_role", { enum: WRITER_ROLES }),
  },
  (table) => [
    index("task_checklist_items_task_position_idx").on(table.taskId, table.position),
    check("task_checklist_items_done_check", sql`(${table.doneAt} IS NULL) = (${table.doneByRole} IS NULL)`),
  ],
);

export const writerTokens = sqliteTable(
  "writer_tokens",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    role: text("role", { enum: WRITER_ROLES }).notNull(),
    // SHA-256 of the token, hex. The token itself is never stored.
    tokenHash: text("token_hash").notNull().unique(),
    createdAt: integer("created_at", { mode: "number" }).notNull(),
    revokedAt: integer("revoked_at", { mode: "number" }),
  },
  (table) => [
    uniqueIndex("writer_tokens_active_name_unique").on(table.name).where(sql`${table.revokedAt} IS NULL`),
    check("writer_tokens_role_check", sql`${table.role} IN (${sql.raw(WRITER_ROLES.map((role) => `'${role}'`).join(", "))})`),
  ],
);

export const writerTokenProjects = sqliteTable(
  "writer_token_projects",
  {
    tokenId: text("token_id")
      .notNull()
      .references(() => writerTokens.id),
    projectId: text("project_id")
      .notNull()
      .references(() => projects.id),
  },
  (table) => [
    primaryKey({ columns: [table.tokenId, table.projectId] }),
    index("writer_token_projects_project_idx").on(table.projectId),
  ],
);
