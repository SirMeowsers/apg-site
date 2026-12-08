CREATE TABLE `customer_memberships` (
	`user_id` text NOT NULL,
	`customer_id` text NOT NULL,
	PRIMARY KEY(`user_id`, `customer_id`),
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `customers` (
	`id` text PRIMARY KEY NOT NULL,
	`display_name` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`vehicle` text NOT NULL,
	`description` text NOT NULL,
	`status` text NOT NULL,
	`author_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`published_at` text,
	CONSTRAINT "jobs_status_check" CHECK("jobs"."status" IN ('draft','published','archived'))
);
--> statement-breakpoint
CREATE INDEX `jobs_public` ON `jobs` (`status`,`published_at`);--> statement-breakpoint
CREATE TABLE `photos` (
	`id` text PRIMARY KEY NOT NULL,
	`job_id` text NOT NULL,
	`object_key` text NOT NULL,
	`content_type` text NOT NULL,
	`byte_size` integer NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`job_id`) REFERENCES `jobs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `photos_object_key_unique` ON `photos` (`object_key`);--> statement-breakpoint
CREATE INDEX `photos_job` ON `photos` (`job_id`);--> statement-breakpoint
CREATE TABLE `service_records` (
	`id` text PRIMARY KEY NOT NULL,
	`vehicle_id` text NOT NULL,
	`title` text NOT NULL,
	`customer_summary` text NOT NULL,
	`staff_notes` text DEFAULT '' NOT NULL,
	`status` text NOT NULL,
	`service_date` text NOT NULL,
	`updated_at` text NOT NULL,
	`updated_by` text NOT NULL,
	FOREIGN KEY (`vehicle_id`) REFERENCES `vehicles`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "service_status" CHECK("service_records"."status" IN ('planned','in_progress','completed'))
);
--> statement-breakpoint
CREATE INDEX `vehicle_records` ON `service_records` (`vehicle_id`,`service_date`);--> statement-breakpoint
CREATE TABLE `shop_status` (
	`singleton` integer PRIMARY KEY NOT NULL,
	`value` integer NOT NULL,
	`updated_at` text NOT NULL,
	`updated_by` text NOT NULL,
	CONSTRAINT "status_singleton" CHECK("shop_status"."singleton"=1),
	CONSTRAINT "status_value" CHECK("shop_status"."value" BETWEEN 0 AND 6)
);
--> statement-breakpoint
CREATE TABLE `staff_customer_access` (
	`user_id` text NOT NULL,
	`customer_id` text NOT NULL,
	PRIMARY KEY(`user_id`, `customer_id`),
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `vehicles` (
	`id` text PRIMARY KEY NOT NULL,
	`customer_id` text NOT NULL,
	`label` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`customer_id`) REFERENCES `customers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `customer_vehicles` ON `vehicles` (`customer_id`);