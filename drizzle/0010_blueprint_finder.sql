CREATE TABLE `blueprint_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`identity_key` text NOT NULL,
	`identity_json` text NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`due_at` integer DEFAULT 0 NOT NULL,
	`lease_token` text,
	`candidates_json` text DEFAULT '[]' NOT NULL,
	`previewed_json` text DEFAULT '{}' NOT NULL,
	`approved_json` text,
	`updated_at` text NOT NULL,
	CONSTRAINT "blueprint_request_status" CHECK("blueprint_requests"."status" IN ('queued','searching','review','unavailable','approved'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `blueprint_requests_identity_key_unique` ON `blueprint_requests` (`identity_key`);--> statement-breakpoint
CREATE INDEX `blueprint_requests_updated` ON `blueprint_requests` (`updated_at`,`id`);