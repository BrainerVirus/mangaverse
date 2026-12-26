import { msg } from '@lingui/core/macro';
import { formatters } from '@/i18n/formatters';
import { i18n } from '@/i18n/runtime';
import type { SyncLocalCounts } from '@/data/sync-repository';

/** A short, stable status line: "Never", "Just now", "12 minutes ago", or a date. */
export function formatLastSync(
  iso: string | null,
  now = Date.now(),
  labels = {
    never: i18n._(msg({ id: 'sync.never', message: `Never` })),
    justNow: i18n._(msg({ id: 'sync.justNow', message: `Just now` })),
  },
): string {
  if (iso === null || iso.length === 0) return labels.never;
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return labels.never;
  const seconds = Math.max(0, Math.round((now - time) / 1000));
  if (seconds < 60) return labels.justNow;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return formatters().relative.format(-minutes, 'minute');
  const hours = Math.round(minutes / 60);
  if (hours < 24) return formatters().relative.format(-hours, 'hour');
  return formatters().date.format(time);
}

/** The day a device was last seen: "today", "yesterday", or a date. The server keeps no time. */
export function formatLastSeenDay(seen: string, now = Date.now()): string {
  // An older server still sends a moment; its first ten characters are the same UTC day.
  const day = Date.parse(seen.slice(0, 10));
  if (!Number.isFinite(day)) return '';
  const ago = Math.max(0, Math.floor(now / 86_400_000) - day / 86_400_000);
  if (ago < 2) return formatters().relativeShort.format(-ago, 'day');
  return formatters().dayOfYear.format(day);
}

export interface UploadRow {
  readonly label: string;
  readonly count: number;
}

/** The preview's per-collection rows, in the order they would be sent. */
export function uploadRows(counts: SyncLocalCounts): readonly UploadRow[] {
  const rows = [
    [msg({ id: 'sync.rows.titles', message: `Titles` }), counts.identities],
    [msg({ id: 'sync.rows.mappings', message: `Provider links` }), counts.mappings],
    [msg({ id: 'sync.rows.library', message: `Library entries` }), counts.libraryEntries],
    [msg({ id: 'sync.rows.categories', message: `Categories` }), counts.categories],
    [msg({ id: 'sync.rows.memberships', message: `Category links` }), counts.memberships],
    [msg({ id: 'sync.rows.progress', message: `Reading progress` }), counts.chapterReadStates],
    [msg({ id: 'sync.rows.reader', message: `Reader settings` }), counts.readerPreferences],
    [msg({ id: 'sync.rows.theme', message: `Theme settings` }), counts.themePreferences],
    [msg({ id: 'sync.rows.themes', message: `Custom themes` }), counts.themes],
    [msg({ id: 'sync.rows.app', message: `App settings` }), counts.appSettings],
    [msg({ id: 'sync.rows.providers', message: `Provider settings` }), counts.providerSettings],
  ] as const;
  return rows.map(([label, count]) => ({ label: i18n._(label), count }));
}
