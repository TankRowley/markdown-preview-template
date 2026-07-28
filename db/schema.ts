import { sql } from "drizzle-orm";
import { index, integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const studyFolders = sqliteTable(
  "study_folders",
  {
    id: text("id").primaryKey(),
    ownerEmail: text("owner_email").notNull(),
    name: text("name").notNull(),
    color: text("color").notNull().default("indigo"),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [index("study_folders_owner_updated_idx").on(table.ownerEmail, table.updatedAt)],
);

export const markdownDocuments = sqliteTable(
  "markdown_documents",
  {
    id: text("id").primaryKey(),
    ownerEmail: text("owner_email").notNull(),
    name: text("name").notNull(),
    content: text("content").notNull(),
    contentBytes: integer("content_bytes").notNull().default(0),
    folderId: text("folder_id"),
    readingProgress: integer("reading_progress").notNull().default(0),
    maxReadingProgress: integer("max_reading_progress").notNull().default(0),
    readingAnchor: text("reading_anchor"),
    readingAnchorRatio: real("reading_anchor_ratio").notNull().default(0),
    progressUpdatedAt: text("progress_updated_at"),
    completedAt: text("completed_at"),
    lastOpenedAt: text("last_opened_at"),
    revision: integer("revision").notNull().default(1),
    progressRevision: integer("progress_revision").notNull().default(0),
    createdAt: text("created_at").notNull().default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("markdown_documents_owner_updated_idx").on(table.ownerEmail, table.updatedAt),
    index("markdown_documents_owner_folder_idx").on(table.ownerEmail, table.folderId),
    index("markdown_documents_owner_opened_idx").on(table.ownerEmail, table.lastOpenedAt),
  ],
);

export const studyActivity = sqliteTable(
  "study_activity",
  {
    id: text("id").primaryKey(),
    ownerEmail: text("owner_email").notNull(),
    documentId: text("document_id").notNull(),
    folderId: text("folder_id"),
    studyDate: text("study_date").notNull(),
    activeSeconds: integer("active_seconds").notNull().default(0),
    readCharacters: integer("read_characters").notNull().default(0),
    completedDocuments: integer("completed_documents").notNull().default(0),
    updatedAt: text("updated_at").notNull().default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index("study_activity_owner_date_idx").on(table.ownerEmail, table.studyDate),
    index("study_activity_owner_folder_date_idx").on(table.ownerEmail, table.folderId, table.studyDate),
  ],
);
