CREATE TABLE `blueprint_watchdog` (
	`singleton` integer PRIMARY KEY NOT NULL,
	`vehicle_cursor` text DEFAULT '' NOT NULL,
	`next_at` integer DEFAULT 0 NOT NULL,
	CONSTRAINT "blueprint_watchdog_singleton" CHECK("blueprint_watchdog"."singleton"=1)
);
--> statement-breakpoint
CREATE INDEX `blueprint_requests_due` ON `blueprint_requests` (`due_at`,`id`) WHERE (status IN ('queued','unavailable','searching') OR (status='review' AND attempts>0)) AND json_extract(identity_json,'$.needsBodyStyle') IS NOT 1;
--> statement-breakpoint
-- Older searches parked any nonempty result in review, including paid listings and the mislabeled S12 sheet.
-- Keep their saved references and original next-search time, and invalidate stale staff edits.
UPDATE blueprint_requests
SET status='unavailable', revision=revision+1
WHERE status='review' AND approved_json IS NULL
  AND json_extract(identity_json,'$.needsBodyStyle') IS NOT 1
  AND NOT EXISTS (
    SELECT 1 FROM json_each(blueprint_requests.candidates_json) AS item
    WHERE json_extract(item.value,'$.importable')=1
      AND lower(json_extract(item.value,'$.sourceUrl')) != 'https://getoutlines.com/blueprints/7259'
      AND lower(json_extract(item.value,'$.sourceUrl')) NOT GLOB 'https://getoutlines.com/blueprints/7259[/?#]*'
      AND lower(json_extract(item.value,'$.sourceUrl')) != 'https://getoutlines.com/blueprints/car/nissan/nissan-s12-silvia-200sx-gazelle.gif'
      AND lower(json_extract(item.value,'$.sourceUrl')) NOT GLOB 'https://getoutlines.com/blueprints/car/nissan/nissan-s12-silvia-200sx-gazelle.gif[?#]*'
  );
--> statement-breakpoint
-- Sheet 7259 shows a hatchback. Free the coupe's lookup key while retaining the immutable
-- drawing id, uploaded views and original attribution referenced by historical work marks.
UPDATE blueprint_requests
SET identity_key='retired:' || id, revision=revision+1
WHERE status='approved' AND identity_key NOT GLOB 'retired:*'
  AND json_extract(identity_json,'$.make')='Nissan'
  AND json_extract(identity_json,'$.chassis')='S12'
  AND json_extract(identity_json,'$.bodyStyle')='coupe'
  AND (
    lower(json_extract(approved_json,'$.sourceUrl'))='https://getoutlines.com/blueprints/7259'
    OR lower(json_extract(approved_json,'$.sourceUrl')) GLOB 'https://getoutlines.com/blueprints/7259[/?#]*'
    OR lower(json_extract(approved_json,'$.sourceUrl'))='https://getoutlines.com/blueprints/car/nissan/nissan-s12-silvia-200sx-gazelle.gif'
    OR lower(json_extract(approved_json,'$.sourceUrl')) GLOB 'https://getoutlines.com/blueprints/car/nissan/nissan-s12-silvia-200sx-gazelle.gif[?#]*'
  );
