CREATE TABLE `study_activity` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_email` text NOT NULL,
	`document_id` text NOT NULL,
	`folder_id` text,
	`study_date` text NOT NULL,
	`active_seconds` integer DEFAULT 0 NOT NULL,
	`read_characters` integer DEFAULT 0 NOT NULL,
	`completed_documents` integer DEFAULT 0 NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `study_activity_owner_date_idx` ON `study_activity` (`owner_email`,`study_date`);--> statement-breakpoint
CREATE INDEX `study_activity_owner_folder_date_idx` ON `study_activity` (`owner_email`,`folder_id`,`study_date`);--> statement-breakpoint
CREATE TABLE `study_folders` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_email` text NOT NULL,
	`name` text NOT NULL,
	`color` text DEFAULT 'indigo' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `study_folders_owner_updated_idx` ON `study_folders` (`owner_email`,`updated_at`);--> statement-breakpoint
ALTER TABLE `markdown_documents` ADD `folder_id` text;--> statement-breakpoint
ALTER TABLE `markdown_documents` ADD `max_reading_progress` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `markdown_documents` ADD `completed_at` text;--> statement-breakpoint
ALTER TABLE `markdown_documents` ADD `last_opened_at` text;--> statement-breakpoint
UPDATE `markdown_documents`
SET `max_reading_progress` = `reading_progress`,
    `completed_at` = CASE
      WHEN `reading_progress` >= 98 THEN COALESCE(`progress_updated_at`, CURRENT_TIMESTAMP)
      ELSE NULL
    END,
    `last_opened_at` = COALESCE(`progress_updated_at`, `updated_at`);--> statement-breakpoint
CREATE INDEX `markdown_documents_owner_folder_idx` ON `markdown_documents` (`owner_email`,`folder_id`);--> statement-breakpoint
CREATE INDEX `markdown_documents_owner_opened_idx` ON `markdown_documents` (`owner_email`,`last_opened_at`);
