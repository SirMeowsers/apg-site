CREATE TABLE `repair_documents` (
	`id` text PRIMARY KEY NOT NULL,
	`transaction_id` text NOT NULL,
	`vehicle_id` text NOT NULL,
	`sequence` integer NOT NULL,
	`kind` text NOT NULL,
	`payload_json` text NOT NULL,
	`request_hash` text NOT NULL,
	`invoice_id` text,
	`evidence_key` text,
	`created_at` text NOT NULL,
	`created_by` text NOT NULL,
	FOREIGN KEY (`transaction_id`) REFERENCES `repair_documents`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`vehicle_id`) REFERENCES `vehicles`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`invoice_id`) REFERENCES `invoice_drafts`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "repair_document_type" CHECK("repair_documents"."kind" IN ('estimate','authorization','work_order','supplement','evidence','invoice','archive','reopen')),
	CONSTRAINT "repair_document_root" CHECK(("repair_documents"."sequence" = 1 AND "repair_documents"."id" = "repair_documents"."transaction_id" AND "repair_documents"."kind" = 'estimate') OR ("repair_documents"."sequence" > 1 AND "repair_documents"."id" <> "repair_documents"."transaction_id" AND "repair_documents"."kind" <> 'estimate'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `repair_documents_invoice_id_unique` ON `repair_documents` (`invoice_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `repair_transaction_sequence` ON `repair_documents` (`transaction_id`,`sequence`);--> statement-breakpoint
CREATE INDEX `repair_vehicle_chronology` ON `repair_documents` (`vehicle_id`,`created_at`,`id`);