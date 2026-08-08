CREATE TABLE `drivers` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`unit` text NOT NULL,
	`phone` text DEFAULT '' NOT NULL,
	`available` integer DEFAULT true NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `partners` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`type` text NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `services` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`partner_id` integer NOT NULL,
	`driver_id` integer NOT NULL,
	`service_date` text NOT NULL,
	`service_time` text NOT NULL,
	`origin` text NOT NULL,
	`destination` text NOT NULL,
	`passenger` text DEFAULT '' NOT NULL,
	`amount` real DEFAULT 0 NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`status` text NOT NULL,
	`credit_delta` integer DEFAULT 0 NOT NULL,
	`captured_by` text NOT NULL,
	`validated_by` text DEFAULT '' NOT NULL,
	`validation_note` text DEFAULT '' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`personal_credit` integer DEFAULT 1 NOT NULL,
	`client_cost` integer DEFAULT 1 NOT NULL,
	`updated_at` text NOT NULL
);
