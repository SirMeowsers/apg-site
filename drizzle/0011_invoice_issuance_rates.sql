CREATE TABLE `invoice_settings` (
	`id` text PRIMARY KEY NOT NULL,
	`labor_rate_cents` integer NOT NULL,
	`revision` integer NOT NULL,
	`updated_at` text NOT NULL,
	`updated_by` text NOT NULL,
	CONSTRAINT "shop_invoice_settings" CHECK("invoice_settings"."id" = 'shop' AND "invoice_settings"."labor_rate_cents" BETWEEN 0 AND 1000000000 AND "invoice_settings"."revision" > 0)
);
--> statement-breakpoint
ALTER TABLE `invoice_drafts` ADD `status` text DEFAULT 'draft' NOT NULL;--> statement-breakpoint
ALTER TABLE `invoice_drafts` ADD `issued_at` text;--> statement-breakpoint
ALTER TABLE `invoice_drafts` ADD `issued_by` text;--> statement-breakpoint
ALTER TABLE `invoice_drafts` ADD `service_record_id` text REFERENCES service_records(id);--> statement-breakpoint
ALTER TABLE `invoice_drafts` ADD `service_label` text;--> statement-breakpoint
ALTER TABLE `invoice_drafts` ADD `authorization_reference` text DEFAULT '' NOT NULL;