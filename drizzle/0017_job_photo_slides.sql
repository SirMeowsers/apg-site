ALTER TABLE photos ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE photos ADD COLUMN removed_at TEXT;
