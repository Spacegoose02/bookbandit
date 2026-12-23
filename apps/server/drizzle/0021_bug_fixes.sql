CREATE TABLE `removed_files` (
	`id` text PRIMARY KEY NOT NULL,
	`book_id` text NOT NULL,
	`rel_path` text NOT NULL,
	`sha256` text NOT NULL,
	`removed_at` integer NOT NULL,
	FOREIGN KEY (`book_id`) REFERENCES `books`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `removed_files_hash_idx` ON `removed_files` (`sha256`);--> statement-breakpoint
CREATE INDEX `removed_files_book_idx` ON `removed_files` (`book_id`);--> statement-breakpoint
ALTER TABLE `reading_progress` ADD `finished_at` integer;--> statement-breakpoint
UPDATE `reading_progress` SET `finished_at` = `client_updated_at` WHERE `finished` = 1;
