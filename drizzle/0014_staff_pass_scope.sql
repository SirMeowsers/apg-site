ALTER TABLE `apg_desk_grants` ADD `scope` text DEFAULT 'desk' NOT NULL;--> statement-breakpoint
ALTER TABLE `apg_desk_passes` ADD `scope` text DEFAULT 'desk' NOT NULL;