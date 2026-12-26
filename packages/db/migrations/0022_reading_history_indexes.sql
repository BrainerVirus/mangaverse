-- #764: index reading history by chapter and manga for same-day deduplication and history queries.
CREATE INDEX `reading_history_chapter_read_at_idx` ON `reading_history` (`chapter_id`,`read_at`);
--> statement-breakpoint
CREATE INDEX `reading_history_manga_read_at_idx` ON `reading_history` (`manga_id`,`read_at`);
