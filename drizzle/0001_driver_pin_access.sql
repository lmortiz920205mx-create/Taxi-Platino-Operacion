ALTER TABLE `drivers` ADD `pin_hash` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `drivers` ADD `pin_salt` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `drivers` ADD `failed_attempts` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `drivers` ADD `locked_until` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `drivers` ADD `pin_updated_at` text DEFAULT '' NOT NULL;
--> statement-breakpoint
CREATE TABLE `driver_sessions` (
  `id` text PRIMARY KEY NOT NULL,
  `driver_id` integer NOT NULL,
  `expires_at` text NOT NULL,
  `created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `staff_users` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `name` text NOT NULL,
  `phone` text NOT NULL,
  `role` text NOT NULL,
  `password_hash` text NOT NULL,
  `password_salt` text NOT NULL,
  `active` integer DEFAULT true NOT NULL,
  `failed_attempts` integer DEFAULT 0 NOT NULL,
  `locked_until` text DEFAULT '' NOT NULL,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `staff_users_phone_unique` ON `staff_users` (`phone`);
--> statement-breakpoint
CREATE TABLE `staff_sessions` (
  `id` text PRIMARY KEY NOT NULL,
  `staff_user_id` integer NOT NULL,
  `expires_at` text NOT NULL,
  `created_at` text NOT NULL
);
