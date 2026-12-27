CREATE TABLE `lane_run_log` (
	`id` text PRIMARY KEY NOT NULL,
	`lane_id` text NOT NULL,
	`started_at` integer NOT NULL,
	`ended_at` integer,
	`end_reason` text,
	`model` text,
	`attempt` integer,
	FOREIGN KEY (`lane_id`) REFERENCES `lanes`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `lane_run_log_lane_ended_idx` ON `lane_run_log` (`lane_id`,`ended_at`);--> statement-breakpoint
CREATE INDEX `lane_run_log_started_idx` ON `lane_run_log` (`started_at`);