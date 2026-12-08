CREATE TABLE `apg_owner_redemptions` (
	`code_hash` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`redeemed_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `shop_registration` (
	`id` text PRIMARY KEY NOT NULL,
	`registered_name` text NOT NULL,
	`address` text NOT NULL,
	`ard_number` text NOT NULL,
	`revision` integer NOT NULL,
	`updated_at` text NOT NULL,
	`updated_by` text NOT NULL,
	CONSTRAINT "current_shop_registration" CHECK("shop_registration"."id" = 'shop' AND "shop_registration"."revision" > 0)
);
