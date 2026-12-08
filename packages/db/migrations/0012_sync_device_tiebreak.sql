-- #226 F2: carry the device id with the acknowledged clock.
--
-- The server merges by (hlc, device_id) and a uuid compares as text, so a client that
-- compares only the HLC loses an update when two devices share a millisecond. The last
-- acknowledged (hlc, device_id) must travel here so a pull orders against it the same way
-- the server does. Existing rows keep an empty device id, which orders before any uuid.
ALTER TABLE `sync_acked` ADD COLUMN `device_id` text NOT NULL DEFAULT '';--> statement-breakpoint
ALTER TABLE `sync_setting_state` ADD COLUMN `device_id` text NOT NULL DEFAULT '';
