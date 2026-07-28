ALTER TABLE `markdown_documents` ADD `content_bytes` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
UPDATE `markdown_documents`
SET `content_bytes` = length(CAST(`content` AS BLOB));
