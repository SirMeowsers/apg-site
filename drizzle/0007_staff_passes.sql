CREATE TABLE `apg_desk_passes` (
	`id` text PRIMARY KEY NOT NULL,
	`label` text NOT NULL,
	`claim_hash` text,
	`expires_at` text NOT NULL,
	`account_id` text,
	`revoked` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `apg_accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `apg_desk_passes_claim_hash_unique` ON `apg_desk_passes` (`claim_hash`);