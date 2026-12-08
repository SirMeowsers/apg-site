ALTER TABLE `vehicles` ADD `year` integer;--> statement-breakpoint
ALTER TABLE `vehicles` ADD `make` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `vehicles` ADD `model` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `vehicles` ADD `trim` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `vehicles` ADD `engine` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `vehicles` ADD `transmission` text DEFAULT 'unknown' NOT NULL;--> statement-breakpoint
ALTER TABLE `vehicles` ADD `body_style` text DEFAULT 'unknown' NOT NULL;