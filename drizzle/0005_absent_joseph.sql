CREATE TABLE `task_checklist_items` (
	`id` text PRIMARY KEY NOT NULL,
	`task_id` text NOT NULL,
	`position` integer NOT NULL,
	`text` text NOT NULL,
	`done_at` integer,
	`done_by_role` text,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "task_checklist_items_done_check" CHECK(("task_checklist_items"."done_at" IS NULL) = ("task_checklist_items"."done_by_role" IS NULL))
);
--> statement-breakpoint
CREATE INDEX `task_checklist_items_task_position_idx` ON `task_checklist_items` (`task_id`,`position`);--> statement-breakpoint
ALTER TABLE `tasks` ADD `checklist_rev` integer DEFAULT 0 NOT NULL;