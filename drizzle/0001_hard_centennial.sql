CREATE TABLE `backlog_items` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`title` text NOT NULL,
	`spec` text,
	`column` text NOT NULL,
	`chat_url` text NOT NULL,
	`flag_reason` text,
	`flag_chat_url` text,
	`flag_raised_at` integer,
	`moved_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "backlog_items_column_check" CHECK("backlog_items"."column" IN ('queue', 'spec')),
	CONSTRAINT "backlog_items_flag_check" CHECK(("backlog_items"."flag_reason" IS NULL) = ("backlog_items"."flag_chat_url" IS NULL) AND ("backlog_items"."flag_reason" IS NULL) = ("backlog_items"."flag_raised_at" IS NULL))
);
--> statement-breakpoint
CREATE INDEX `backlog_items_project_idx` ON `backlog_items` (`project_id`);--> statement-breakpoint
CREATE TABLE `lanes` (
	`id` text PRIMARY KEY NOT NULL,
	`backlog_item_id` text NOT NULL,
	`project_id` text NOT NULL,
	`name` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`backlog_item_id`) REFERENCES `backlog_items`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `lanes_backlog_item_idx` ON `lanes` (`backlog_item_id`);--> statement-breakpoint
CREATE INDEX `lanes_project_idx` ON `lanes` (`project_id`);--> statement-breakpoint
CREATE TABLE `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `projects_slug_unique` ON `projects` (`slug`);--> statement-breakpoint
CREATE TABLE `tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`lane_id` text NOT NULL,
	`project_id` text NOT NULL,
	`title` text NOT NULL,
	`status` text NOT NULL,
	`pr_url` text,
	`finished_at` integer,
	`chat_url` text NOT NULL,
	`flag_reason` text,
	`flag_chat_url` text,
	`flag_raised_at` integer,
	`moved_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`lane_id`) REFERENCES `lanes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "tasks_status_check" CHECK("tasks"."status" IN ('in_progress', 'pr_open', 'done', 'cancelled')),
	CONSTRAINT "tasks_flag_check" CHECK(("tasks"."flag_reason" IS NULL) = ("tasks"."flag_chat_url" IS NULL) AND ("tasks"."flag_reason" IS NULL) = ("tasks"."flag_raised_at" IS NULL)),
	CONSTRAINT "tasks_finished_check" CHECK(("tasks"."finished_at" IS NOT NULL) = ("tasks"."status" IN ('done', 'cancelled')))
);
--> statement-breakpoint
CREATE INDEX `tasks_lane_idx` ON `tasks` (`lane_id`);--> statement-breakpoint
CREATE INDEX `tasks_project_idx` ON `tasks` (`project_id`);--> statement-breakpoint
CREATE TABLE `writer_token_projects` (
	`token_id` text NOT NULL,
	`project_id` text NOT NULL,
	PRIMARY KEY(`token_id`, `project_id`),
	FOREIGN KEY (`token_id`) REFERENCES `writer_tokens`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `writer_token_projects_project_idx` ON `writer_token_projects` (`project_id`);--> statement-breakpoint
CREATE TABLE `writer_tokens` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`role` text NOT NULL,
	`token_hash` text NOT NULL,
	`created_at` integer NOT NULL,
	`revoked_at` integer,
	CONSTRAINT "writer_tokens_role_check" CHECK("writer_tokens"."role" IN ('front_desk', 'ba', 'coordinator'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `writer_tokens_token_hash_unique` ON `writer_tokens` (`token_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `writer_tokens_active_name_unique` ON `writer_tokens` (`name`) WHERE "writer_tokens"."revoked_at" IS NULL;