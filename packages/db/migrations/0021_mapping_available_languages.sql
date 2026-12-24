-- #840: the chapter languages a source says one title has.
--
-- NULL means the source has not said, which is every existing mapping until its next refresh.
-- Otherwise it holds a JSON array of canonical language tags. It is source data: not synced.
ALTER TABLE `manga_provider_mappings` ADD `available_languages_json` text;
