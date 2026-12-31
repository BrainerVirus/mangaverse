-- The year a series started, the audience it is drawn for and its last chapter's number, as its
-- source says.
--
-- NULL means the source has not said, which is every existing title until its next refresh. They
-- are source data: not synced, and read again from the source on another device.
ALTER TABLE `manga_identities` ADD `release_year` integer;--> statement-breakpoint
ALTER TABLE `manga_identities` ADD `demographic` text;--> statement-breakpoint
ALTER TABLE `manga_identities` ADD `final_chapter` text;
