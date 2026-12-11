CREATE TABLE `confirmations` (
	`report_id` text NOT NULL,
	`user_id` text NOT NULL,
	`value` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	PRIMARY KEY(`report_id`, `user_id`),
	FOREIGN KEY (`report_id`) REFERENCES `reports`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `duplicate_suggestions` (
	`id` text PRIMARY KEY NOT NULL,
	`report_id` text NOT NULL,
	`candidate_group_id` text NOT NULL,
	`image_similarity` real,
	`distance_m` real,
	`time_gap_days` real,
	`combined_score` real,
	`decision` text NOT NULL,
	`unmerged` integer,
	`reviewed_by` text NOT NULL,
	`reviewed_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `embeddings` (
	`report_id` text PRIMARY KEY NOT NULL,
	`vector` text NOT NULL,
	`model` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`report_id`) REFERENCES `reports`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `password_resets` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `push_tokens` (
	`user_id` text NOT NULL,
	`token` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	PRIMARY KEY(`user_id`, `token`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `report_photos` (
	`report_id` text NOT NULL,
	`id` text NOT NULL,
	`user_id` text NOT NULL,
	`data` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	PRIMARY KEY(`report_id`, `id`),
	FOREIGN KEY (`report_id`) REFERENCES `reports`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `reports` (
	`id` text PRIMARY KEY NOT NULL,
	`reporter_id` text NOT NULL,
	`title` text NOT NULL,
	`category` text NOT NULL,
	`street` text NOT NULL,
	`area` text NOT NULL,
	`report_count` integer DEFAULT 1 NOT NULL,
	`status` text DEFAULT 'received' NOT NULL,
	`reported_on` text NOT NULL,
	`received_at` text NOT NULL,
	`danger` integer DEFAULT false NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`photo_tone` text DEFAULT '' NOT NULL,
	`map_x` real NOT NULL,
	`map_y` real NOT NULL,
	`accuracy` real,
	`latitude` real,
	`longitude` real,
	`geohash` text,
	`similar_hint` text,
	`thumbnail` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`status_note` text,
	`assigned_to` text,
	`verified_at` text,
	`verified_at_ts` integer,
	`resolved_on` text,
	`resolved_at_ts` integer,
	`awaiting_confirmation` integer,
	`pre_removal` text,
	`removed_by` text,
	`severity` integer,
	`merged_into` text,
	`merge_score` text,
	`merged_by` text,
	`merged_at` integer,
	`pre_merge` text,
	`not_duplicate_of` text,
	`recurrence_of` text,
	`image_scores` text,
	`image_analysis` text,
	`confirm_still_there` integer DEFAULT 0 NOT NULL,
	`confirm_fixed` integer DEFAULT 0 NOT NULL,
	`fix_reviewed_count` integer
);
--> statement-breakpoint
CREATE INDEX `reports_status_idx` ON `reports` (`status`);--> statement-breakpoint
CREATE INDEX `reports_merged_into_idx` ON `reports` (`merged_into`);--> statement-breakpoint
CREATE INDEX `reports_category_created_idx` ON `reports` (`category`,`created_at`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sessions_user_idx` ON `sessions` (`user_id`);--> statement-breakpoint
CREATE TABLE `settings` (
	`id` text PRIMARY KEY NOT NULL,
	`data` text NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `supporters` (
	`report_id` text NOT NULL,
	`user_id` text NOT NULL,
	`joined_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`similar_hint` text,
	PRIMARY KEY(`report_id`, `user_id`),
	FOREIGN KEY (`report_id`) REFERENCES `reports`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `supporters_user_idx` ON `supporters` (`user_id`);--> statement-breakpoint
CREATE TABLE `tips` (
	`id` text PRIMARY KEY NOT NULL,
	`audience` text DEFAULT 'all' NOT NULL,
	`order` integer DEFAULT 0 NOT NULL,
	`icon` text DEFAULT 'shield' NOT NULL,
	`category` text DEFAULT '' NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`body` text DEFAULT '' NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text,
	`password_hash` text,
	`is_anonymous` integer DEFAULT false NOT NULL,
	`disabled` integer DEFAULT false NOT NULL,
	`full_name` text,
	`lgu` text,
	`role` text DEFAULT 'resident' NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_unique` ON `users` (`email`);