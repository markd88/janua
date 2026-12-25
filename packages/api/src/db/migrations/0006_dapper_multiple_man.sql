CREATE TABLE `answer_times` (
	`day` text NOT NULL,
	`measure` text NOT NULL,
	`up_to_ms` integer NOT NULL,
	`count` integer NOT NULL,
	`total_ms` integer NOT NULL,
	PRIMARY KEY(`day`, `measure`, `up_to_ms`)
);
