CREATE TABLE `invoice_drafts` (
	`id` text PRIMARY KEY NOT NULL,
	`vehicle_id` text NOT NULL,
	`customer_name` text NOT NULL,
	`vehicle_label` text NOT NULL,
	`invoice_date` text NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`calculation_json` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`updated_by` text NOT NULL,
	FOREIGN KEY (`vehicle_id`) REFERENCES `vehicles`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `invoice_drafts_vehicle` ON `invoice_drafts` (`vehicle_id`,`updated_at`);