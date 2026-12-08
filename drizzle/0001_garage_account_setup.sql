CREATE TABLE `garage_profiles` (
	`user_id` text PRIMARY KEY NOT NULL,
	`customer_id` text NOT NULL,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `garage_profiles_customer_id_unique` ON `garage_profiles` (`customer_id`);--> statement-breakpoint
CREATE TABLE `garage_setup_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`account_email` text NOT NULL,
	`display_name` text NOT NULL,
	`vehicle_label` text NOT NULL,
	`status` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`reviewed_at` text,
	`reviewed_by` text,
	`customer_id` text,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "garage_setup_status" CHECK("garage_setup_requests"."status" IN ('pending','approved','declined'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `garage_setup_requests_user_id_unique` ON `garage_setup_requests` (`user_id`);--> statement-breakpoint
CREATE INDEX `garage_setup_pending` ON `garage_setup_requests` (`status`,`created_at`);--> statement-breakpoint
CREATE TABLE `garage_setup_reviews` (
	`id` text PRIMARY KEY NOT NULL,
	`request_id` text NOT NULL,
	`owner_id` text NOT NULL,
	`customer_id` text,
	`decision` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`request_id`) REFERENCES `garage_setup_requests`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "garage_setup_review_decision" CHECK("garage_setup_reviews"."decision" IN ('approved','declined','reopened'))
);
