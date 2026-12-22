-- #769: the chapter language chosen for one title.
--
-- NULL follows the source and app content languages, which is how every existing title behaves.
-- Otherwise it holds the same `{kind:'all'}` / `{kind:'only',tags:[...]}` JSON as those settings.
ALTER TABLE `manga_identities` ADD `chapter_selection_json` text;
