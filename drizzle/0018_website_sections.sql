CREATE TABLE website_sections(section_key TEXT PRIMARY KEY, draft_json TEXT, published_json TEXT, revision INTEGER NOT NULL DEFAULT 0);
--> statement-breakpoint
CREATE TABLE website_section_photos(id TEXT PRIMARY KEY, section_key TEXT NOT NULL, object_key TEXT NOT NULL, content_type TEXT NOT NULL);
