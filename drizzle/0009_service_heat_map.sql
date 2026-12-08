ALTER TABLE `service_records` ADD `map_points` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `service_records` ADD `revision` integer DEFAULT 1 NOT NULL;