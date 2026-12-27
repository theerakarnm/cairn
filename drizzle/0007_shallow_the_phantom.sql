CREATE TABLE `github_deliveries` (
	`id` text PRIMARY KEY NOT NULL,
	`received_at` integer NOT NULL,
	`outcome` text NOT NULL,
	`reason` text
);
--> statement-breakpoint
ALTER TABLE `projects` ADD `repo` text;--> statement-breakpoint
CREATE UNIQUE INDEX `projects_repo_unique` ON `projects` (`repo`);--> statement-breakpoint
CREATE INDEX `lanes_repo_branch_idx` ON `lanes` (`repo`,`branch`);