-- #S8: content language and stable release identity for chapters.
--
-- Identity moves from the display number to the provider's stable release. Existing
-- rows keep their local id and progress: `release_id` is backfilled from
-- `provider_chapter_id` whenever the old code recorded one. Rows that share a
-- provider chapter id across different numbers (a genuine legacy collision) are left
-- unresolved (`release_id` NULL) instead of being deleted; the partial unique index
-- then holds only resolved rows.
ALTER TABLE `chapters` ADD COLUMN `release_id` text;--> statement-breakpoint
ALTER TABLE `chapters` ADD COLUMN `language` text NOT NULL DEFAULT 'und';--> statement-breakpoint
UPDATE `chapters` SET `release_id` = `provider_chapter_id`
WHERE `provider_chapter_id` IS NOT NULL AND `provider_chapter_id` <> '';--> statement-breakpoint
-- Keep the earliest number (then id) per release; every other copy stays as an
-- unresolved legacy row so no reading state, page or download loses its parent.
UPDATE `chapters` SET `release_id` = NULL
WHERE `release_id` IS NOT NULL AND `id` NOT IN (
  SELECT `id` FROM (
    SELECT
      `id`,
      ROW_NUMBER() OVER (
        PARTITION BY `provider_mapping_id`, `release_id`
        ORDER BY `chapter_index`, `id`
      ) AS `position`
    FROM `chapters`
    WHERE `release_id` IS NOT NULL
  ) WHERE `position` = 1
);--> statement-breakpoint
DROP INDEX IF EXISTS `chapters_mapping_index_uidx`;--> statement-breakpoint
CREATE UNIQUE INDEX `chapters_mapping_release_uidx`
  ON `chapters` (`provider_mapping_id`, `release_id`)
  WHERE `release_id` IS NOT NULL;--> statement-breakpoint
CREATE INDEX `chapters_mapping_index_id_idx`
  ON `chapters` (`provider_mapping_id`, `chapter_index`, `id`);--> statement-breakpoint
CREATE INDEX `chapters_manga_index_id_idx`
  ON `chapters` (`manga_id`, `chapter_index`, `id`);--> statement-breakpoint
CREATE INDEX `chapters_mapping_language_idx`
  ON `chapters` (`provider_mapping_id`, `language`);
