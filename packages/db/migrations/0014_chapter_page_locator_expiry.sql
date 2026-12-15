-- #S14b/S9 follow-up: typed locator expiry and stable page identity for chapter pages.
--
-- Page locators are volatile remote URLs; the stable page identity is the chapter
-- (release) plus the 0-based page index. Existing rows keep their ids and metadata:
-- `locator_expires_at` stays NULL until a provider supplies a typed expiry signal.
-- Legacy duplicate rows for the same chapter/index are collapsed (keeping the earliest
-- row) before the unique index keys each locator row by stable page identity.
ALTER TABLE `chapter_pages` ADD COLUMN `locator_expires_at` text;--> statement-breakpoint
DELETE FROM `chapter_pages` WHERE `rowid` NOT IN (
  SELECT MIN(`rowid`) FROM `chapter_pages` GROUP BY `chapter_id`, `page_index`
);--> statement-breakpoint
CREATE UNIQUE INDEX `chapter_pages_chapter_index_uidx`
  ON `chapter_pages` (`chapter_id`, `page_index`);
