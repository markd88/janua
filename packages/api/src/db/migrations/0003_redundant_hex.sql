CREATE TABLE `jobs` (
	`kind` text NOT NULL,
	`key` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`run_at` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`kind`, `key`)
);
--> statement-breakpoint
INSERT INTO jobs (kind, key, attempts, run_at, created_at)
SELECT 'lead_delivery', lead_id, attempts, next_attempt_at, created_at FROM lead_deliveries ORDER BY rowid;
