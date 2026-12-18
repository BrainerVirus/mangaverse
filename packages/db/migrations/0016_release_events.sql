-- #W4.4/B1: release radar inbox (durable new-chapter events).
--
-- A release event is recorded when a user-triggered update check discovers a
-- genuinely new chapter for a library title. The table is local-only: never
-- synced (no outbox/payload collection or host change trigger) and included in
-- backups. `chapter_id` is unique so re-checking the same release keeps the
-- original event and its seen/dismissed state. Rows cascade away with their
-- title or chapter. `detected_at`, `seen_at` and `dismissed_at` are ISO-8601
-- UTC instants; active and retention queries use the indexes below.
CREATE TABLE IF NOT EXISTS `release_events` (
  `id` text PRIMARY KEY NOT NULL,
  `manga_id` text NOT NULL,
  `chapter_id` text NOT NULL,
  `provider_id` text,
  `detected_at` text NOT NULL,
  `seen_at` text,
  `dismissed_at` text,
  CONSTRAINT `release_events_manga_id_manga_identities_id_fk` FOREIGN KEY (`manga_id`) REFERENCES `manga_identities`(`id`) ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT `release_events_chapter_id_chapters_id_fk` FOREIGN KEY (`chapter_id`) REFERENCES `chapters`(`id`) ON UPDATE CASCADE ON DELETE CASCADE
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `release_events_chapter_uidx` ON `release_events` (`chapter_id`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `release_events_manga_idx` ON `release_events` (`manga_id`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `release_events_active_idx` ON `release_events` (`seen_at`, `detected_at`) WHERE `dismissed_at` IS NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `release_events_detected_idx` ON `release_events` (`detected_at`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `release_events_dismissed_idx` ON `release_events` (`dismissed_at`);--> statement-breakpoint
-- Release baselines (W4.4/B1): one durable baseline per provider mapping check
-- context. The first successful update check for a mapping seeds the row and
-- records no events; later checks record only genuinely new chapters. Local-only
-- (never synced or put in the outbox) and included in backups. Rows cascade with
-- their title or provider mapping.
CREATE TABLE IF NOT EXISTS `release_baselines` (
  `provider_mapping_id` text PRIMARY KEY NOT NULL,
  `manga_id` text NOT NULL,
  `baselined_at` text NOT NULL,
  CONSTRAINT `release_baselines_provider_mapping_id_manga_provider_mappings_id_fk` FOREIGN KEY (`provider_mapping_id`) REFERENCES `manga_provider_mappings`(`id`) ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT `release_baselines_manga_id_manga_identities_id_fk` FOREIGN KEY (`manga_id`) REFERENCES `manga_identities`(`id`) ON UPDATE CASCADE ON DELETE CASCADE
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `release_baselines_manga_idx` ON `release_baselines` (`manga_id`);
