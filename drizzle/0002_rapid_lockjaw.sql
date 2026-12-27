CREATE TABLE `runner` (
	`id` integer PRIMARY KEY NOT NULL,
	`lane_id` text,
	`holder` text,
	`lease_expires_at` integer,
	`blocked_until` integer,
	`blocked_reason` text,
	CONSTRAINT "runner_single_row_check" CHECK("runner"."id" = 1)
);
--> statement-breakpoint
ALTER TABLE `lanes` ADD `slug` text;--> statement-breakpoint
ALTER TABLE `lanes` ADD `repo` text;--> statement-breakpoint
ALTER TABLE `lanes` ADD `branch` text;--> statement-breakpoint
ALTER TABLE `lanes` ADD `worktree_path` text;--> statement-breakpoint
ALTER TABLE `lanes` ADD `state` text;--> statement-breakpoint
ALTER TABLE `lanes` ADD `state_at` integer;--> statement-breakpoint
ALTER TABLE `lanes` ADD `last_wip_sha` text;--> statement-breakpoint
ALTER TABLE `lanes` ADD `last_wip_at` integer;--> statement-breakpoint
ALTER TABLE `lanes` ADD `dirty_files` integer;--> statement-breakpoint
ALTER TABLE `lanes` ADD `unpushed_commits` integer;--> statement-breakpoint
ALTER TABLE `lanes` ADD `notes` text;--> statement-breakpoint
ALTER TABLE `lanes` ADD `model` text;--> statement-breakpoint
ALTER TABLE `lanes` ADD `effort` text;--> statement-breakpoint
ALTER TABLE `lanes` ADD `attempts` integer;--> statement-breakpoint
ALTER TABLE `lanes` ADD `pr_url` text;--> statement-breakpoint
ALTER TABLE `lanes` ADD `worktree_deleted_at` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `lanes_project_slug_unique` ON `lanes` (`project_id`,`slug`) WHERE "lanes"."slug" IS NOT NULL;