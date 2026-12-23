CREATE TABLE `knowledge_passages` (
	`id` text PRIMARY KEY NOT NULL,
	`source_id` text NOT NULL,
	`generation` integer NOT NULL,
	`page_url` text,
	`page_title` text NOT NULL,
	`heading` text NOT NULL,
	`content` text NOT NULL,
	`embedding` blob,
	`embedding_model` text,
	FOREIGN KEY (`source_id`) REFERENCES `knowledge_sources`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `knowledge_passages_source_id_idx` ON `knowledge_passages` (`source_id`);--> statement-breakpoint
CREATE TABLE `knowledge_sources` (
	`id` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`name` text NOT NULL,
	`url` text,
	`text` text,
	`status` text NOT NULL,
	`error` text,
	`warnings` text NOT NULL,
	`pages_found` integer NOT NULL,
	`pages_read` integer NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `knowledge` ADD `embedding` blob;--> statement-breakpoint
ALTER TABLE `knowledge` ADD `embedding_model` text;--> statement-breakpoint
CREATE VIRTUAL TABLE knowledge_passages_fts USING fts5(heading, content, content='knowledge_passages', content_rowid='rowid', tokenize='porter unicode61 remove_diacritics 2');--> statement-breakpoint
CREATE TRIGGER knowledge_passages_fts_insert AFTER INSERT ON knowledge_passages BEGIN
  INSERT INTO knowledge_passages_fts(rowid, heading, content) VALUES (new.rowid, new.heading, new.content);
END;--> statement-breakpoint
CREATE TRIGGER knowledge_passages_fts_delete AFTER DELETE ON knowledge_passages BEGIN
  INSERT INTO knowledge_passages_fts(knowledge_passages_fts, rowid, heading, content) VALUES ('delete', old.rowid, old.heading, old.content);
END;--> statement-breakpoint
CREATE TRIGGER knowledge_passages_fts_update AFTER UPDATE OF heading, content ON knowledge_passages BEGIN
  INSERT INTO knowledge_passages_fts(knowledge_passages_fts, rowid, heading, content) VALUES ('delete', old.rowid, old.heading, old.content);
  INSERT INTO knowledge_passages_fts(rowid, heading, content) VALUES (new.rowid, new.heading, new.content);
END;
