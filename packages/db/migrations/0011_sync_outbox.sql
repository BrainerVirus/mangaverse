-- #226: local sync outbox and per-account state.
--
-- The outbox is written in the same transaction as each local change (spec S5) and
-- removed only once the server acknowledges the push. `sync_acked` remembers the last
-- server revision applied locally, so a pulled row is never re-applied from an older HLC
-- and a returning device can tell which local rows once reached the server.
--
-- Nothing here is synced: `sync_state`, `sync_outbox`, `sync_acked`, `sync_pending` and
-- `sync_setting_state` are device bookkeeping (spec 08-sync.md, "Sync bookkeeping").

-- One pending local change. `field` is NULL for a whole record and the setting key for a
-- per-field app/provider setting. `op` is `upsert` | `delete`. One row per
-- (collection, record_key, field): a later local edit replaces the earlier pending one,
-- keeping the newest HLC, so the outbox is bounded by the number of changed records.
CREATE TABLE IF NOT EXISTS `sync_outbox` (
  `id` text PRIMARY KEY NOT NULL,
  `account_id` text NOT NULL,
  `collection` text NOT NULL,
  `record_key` text NOT NULL,
  `field` text,
  `hlc` text NOT NULL,
  `device_id` text NOT NULL,
  `op` text NOT NULL,
  `payload_json` text,
  `created_at` text NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `sync_outbox_record_uidx`
  ON `sync_outbox` (`account_id`, `collection`, `record_key`, `field`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `sync_outbox_account_created_idx`
  ON `sync_outbox` (`account_id`, `created_at`);--> statement-breakpoint

-- Last server state applied or acknowledged for a key. `field` is '' for a whole record.
CREATE TABLE IF NOT EXISTS `sync_acked` (
  `account_id` text NOT NULL,
  `collection` text NOT NULL,
  `record_key` text NOT NULL,
  `field` text NOT NULL DEFAULT '',
  `hlc` text NOT NULL,
  `server_seq` integer NOT NULL,
  `deleted` integer NOT NULL DEFAULT 0,
  `updated_at` text NOT NULL,
  PRIMARY KEY (`account_id`, `collection`, `record_key`, `field`)
);--> statement-breakpoint

-- A pulled record whose parent has not arrived (or whose local row cannot yet be
-- created, such as chapter read state before its chapter). Retried each sync until it
-- applies, then removed. Never re-enqueued.
CREATE TABLE IF NOT EXISTS `sync_pending` (
  `account_id` text NOT NULL,
  `collection` text NOT NULL,
  `record_key` text NOT NULL,
  `hlc` text NOT NULL,
  `device_id` text NOT NULL,
  `deleted` integer NOT NULL DEFAULT 0,
  `payload_json` text,
  `server_seq` integer NOT NULL,
  `created_at` text NOT NULL,
  PRIMARY KEY (`account_id`, `collection`, `record_key`)
);--> statement-breakpoint

-- The HLC last applied for a per-field setting, to order a pull against a pending
-- local edit without reading the outbox on every field.
CREATE TABLE IF NOT EXISTS `sync_setting_state` (
  `account_id` text NOT NULL,
  `collection` text NOT NULL,
  `record_key` text NOT NULL,
  `field` text NOT NULL,
  `hlc` text NOT NULL,
  `updated_at` text NOT NULL,
  PRIMARY KEY (`account_id`, `collection`, `record_key`, `field`)
);
