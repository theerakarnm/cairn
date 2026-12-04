import { sql } from "drizzle-orm";
import { check, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { WRITER_ROLES } from "../../shared/writer-roles";
import { user } from "./auth-schema";
import { TASK_STATUSES } from "./task-moves";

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
  },
  (table) => [index("lanes_backlog_item_idx").on(table.backlogItemId), index("lanes_project_idx").on(table.projectId)],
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
    status: text("status", { enum: TASK_STATUSES }).notNull(),
    prUrl: text("pr_url"),
    finishedAt: integer("finished_at", { mode: "number" }),
    chatUrl: text("chat_url").notNull(),
    flagReason: text("flag_reason"),
    flagChatUrl: text("flag_chat_url"),
    flagRaisedAt: integer("flag_raised_at", { mode: "number" }),
    movedAt: integer("moved_at", { mode: "number" }).notNull(),
    createdAt: integer("created_at", { mode: "number" }).notNull(),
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
    check("writer_tokens_role_check", sql`${table.role} IN ('front_desk', 'ba', 'coordinator')`),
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
