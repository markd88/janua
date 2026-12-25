CREATE TABLE `knowledge_match_counts` (
	`day` text NOT NULL,
	`kind` text NOT NULL,
	`key` text NOT NULL,
	`label` text NOT NULL,
	`count` integer NOT NULL,
	PRIMARY KEY(`day`, `kind`, `key`)
);
--> statement-breakpoint
CREATE TABLE `unanswered_questions` (
	`day` text NOT NULL,
	`id` text NOT NULL,
	`question` text NOT NULL,
	`count` integer NOT NULL,
	PRIMARY KEY(`day`, `id`)
);
