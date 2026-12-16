-- #W4.3/Q7: saved library views (owner decision O8d).
--
-- A saved view is a named local-only library filter predicate, separate from
-- categories: never synced (no outbox/payload collection) and included in
-- backups. `filter_json` stores the versioned predicate wrapper over the
-- supported LibraryViewState filter fields; malformed rows are skipped on read.
-- Names are unique case-insensitively and `sort_index` orders the chip row.
CREATE TABLE IF NOT EXISTS `library_views` (
  `id` text PRIMARY KEY NOT NULL,
  `name` text NOT NULL,
  `filter_json` text NOT NULL,
  `sort_index` integer DEFAULT 0 NOT NULL,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `library_views_name_uidx`
  ON `library_views` (`name` COLLATE NOCASE);
