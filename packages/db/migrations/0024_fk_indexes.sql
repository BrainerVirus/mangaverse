CREATE INDEX IF NOT EXISTS `manga_tag_memberships_tag_idx` ON `manga_tag_memberships` (`tag_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `migration_history_manga_idx` ON `migration_history` (`manga_id`);
