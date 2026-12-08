CREATE TABLE `apg_accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`principal` text NOT NULL,
	`email` text NOT NULL,
	`first_name` text DEFAULT '' NOT NULL,
	`last_initial` text DEFAULT '' NOT NULL,
	`phone` text DEFAULT '' NOT NULL,
	`password_hash` text,
	`recovery_hash` text,
	`claim_hash` text,
	`claim_expires` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `apg_accounts_principal_unique` ON `apg_accounts` (`principal`);--> statement-breakpoint
CREATE UNIQUE INDEX `apg_accounts_email_unique` ON `apg_accounts` (`email`);--> statement-breakpoint
CREATE UNIQUE INDEX `apg_accounts_claim_hash_unique` ON `apg_accounts` (`claim_hash`);--> statement-breakpoint
CREATE TABLE `apg_auth_limits` (
	`bucket` text PRIMARY KEY NOT NULL,
	`count` integer NOT NULL,
	`expires_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `apg_auth_limits_expiry` ON `apg_auth_limits` (`expires_at`);--> statement-breakpoint
CREATE TABLE `apg_desk_grants` (
	`email` text PRIMARY KEY NOT NULL,
	`account_id` text,
	`claim_hash` text,
	`expires_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `apg_accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `apg_desk_grants_claim_hash_unique` ON `apg_desk_grants` (`claim_hash`);--> statement-breakpoint
CREATE TABLE `apg_machine` (
	`id` integer PRIMARY KEY NOT NULL,
	`pair_hash` text,
	`expires_at` text,
	`token_hash` text,
	`last_sync` text
);
--> statement-breakpoint
CREATE TABLE `apg_sessions` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`expires_at` text NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `apg_accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `apg_sessions_account` ON `apg_sessions` (`account_id`);--> statement-breakpoint
CREATE INDEX `apg_sessions_expires` ON `apg_sessions` (`expires_at`);--> statement-breakpoint
CREATE TABLE `visit_settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`hours` text NOT NULL,
	`walk_ins` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `inquiries` ADD `photo_key` text;--> statement-breakpoint
ALTER TABLE `inquiries` ADD `photo_type` text;--> statement-breakpoint
ALTER TABLE `jobs` ADD `complaint` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `jobs` ADD `finding` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `jobs` ADD `work_done` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `service_records` ADD `service_area` text DEFAULT 'general' NOT NULL;--> statement-breakpoint
ALTER TABLE `service_records` ADD `mileage` integer;--> statement-breakpoint
ALTER TABLE `service_records` ADD `invoice_snapshot` text;