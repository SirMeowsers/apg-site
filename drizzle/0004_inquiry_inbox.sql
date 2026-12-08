CREATE TABLE `inquiries` (
	`id` text PRIMARY KEY NOT NULL,
	`request_id` text NOT NULL,
	`payload_hash` text NOT NULL,
	`name` text NOT NULL,
	`vehicle` text NOT NULL,
	`type` text NOT NULL,
	`details` text NOT NULL,
	`contact_method` text NOT NULL,
	`contact` text NOT NULL,
	`status` text DEFAULT 'new' NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`updated_by` text,
	CONSTRAINT "inquiry_status" CHECK("inquiries"."status" IN ('new','in_progress','closed')),
	CONSTRAINT "inquiry_contact_method" CHECK("inquiries"."contact_method" IN ('email','phone'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `inquiries_request_id_unique` ON `inquiries` (`request_id`);--> statement-breakpoint
CREATE INDEX `inquiries_created` ON `inquiries` (`created_at`);--> statement-breakpoint
CREATE INDEX `inquiries_status` ON `inquiries` (`status`,`created_at`);--> statement-breakpoint
CREATE TABLE `inquiry_rate_limits` (
	`bucket` text PRIMARY KEY NOT NULL,
	`count` integer NOT NULL,
	`expires_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `inquiry_limits_expiry` ON `inquiry_rate_limits` (`expires_at`);--> statement-breakpoint
CREATE TABLE `inquiry_reads` (
	`inquiry_id` text NOT NULL,
	`user_id` text NOT NULL,
	`read_at` text NOT NULL,
	PRIMARY KEY(`inquiry_id`, `user_id`),
	FOREIGN KEY (`inquiry_id`) REFERENCES `inquiries`(`id`) ON UPDATE no action ON DELETE no action
);
