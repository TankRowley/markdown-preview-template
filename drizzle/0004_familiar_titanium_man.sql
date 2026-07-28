ALTER TABLE `markdown_documents` ADD `revision` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `markdown_documents` ADD `progress_revision` integer DEFAULT 0 NOT NULL;