ALTER TABLE `markdown_documents` ADD `reading_progress` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `markdown_documents` ADD `reading_anchor` text;--> statement-breakpoint
ALTER TABLE `markdown_documents` ADD `reading_anchor_ratio` real DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `markdown_documents` ADD `progress_updated_at` text;