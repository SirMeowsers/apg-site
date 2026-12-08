ALTER TABLE `vehicles` ADD `blueprint_key` text;--> statement-breakpoint
ALTER TABLE `vehicles` ADD `blueprint_revision` integer DEFAULT 0 NOT NULL;