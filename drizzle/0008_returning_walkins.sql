CREATE TABLE `apg_walkins` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`first_name` text NOT NULL,
	`last_initial` text NOT NULL,
	`phone` text NOT NULL,
	`customer_id` text NOT NULL,
	`vehicle` text DEFAULT '' NOT NULL,
	`claim_hash` text,
	`expires_at` text NOT NULL,
	`created_at` text NOT NULL,
	`linked_at` text,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `apg_walkins_claim_hash_unique` ON `apg_walkins` (`claim_hash`);--> statement-breakpoint
CREATE INDEX `apg_walkins_email` ON `apg_walkins` (`email`,`linked_at`);