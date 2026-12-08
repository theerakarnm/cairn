PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_writer_tokens` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`role` text NOT NULL,
	`token_hash` text NOT NULL,
	`created_at` integer NOT NULL,
	`revoked_at` integer,
	CONSTRAINT "writer_tokens_role_check" CHECK("__new_writer_tokens"."role" IN ('front_desk', 'ba', 'coordinator', 'engineer'))
);
--> statement-breakpoint
INSERT INTO `__new_writer_tokens`("id", "name", "role", "token_hash", "created_at", "revoked_at") SELECT "id", "name", "role", "token_hash", "created_at", "revoked_at" FROM `writer_tokens`;--> statement-breakpoint
DROP TABLE `writer_tokens`;--> statement-breakpoint
ALTER TABLE `__new_writer_tokens` RENAME TO `writer_tokens`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `writer_tokens_token_hash_unique` ON `writer_tokens` (`token_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `writer_tokens_active_name_unique` ON `writer_tokens` (`name`) WHERE "writer_tokens"."revoked_at" IS NULL;