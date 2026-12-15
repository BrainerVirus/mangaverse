import { formatters } from '@/i18n/formatters';
import type { SyncLocalCounts } from '@/data/sync-repository';

/** A short, stable status line: "Never", "Just now", "12 minutes ago", or a date. */
export function formatLastSync(
  iso: string | null,
  now = Date.now(),
  labels = { never: 'Never', justNow: 'Just now' },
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

export interface UploadRow {
  readonly label: string;
  readonly count: number;
}

/** The preview's per-collection rows, in the order they would be sent. */
export function uploadRows(counts: SyncLocalCounts): readonly UploadRow[] {
  return [
    { label: 'Titles', count: counts.identities },
    { label: 'Provider links', count: counts.mappings },
    { label: 'Library entries', count: counts.libraryEntries },
    { label: 'Categories', count: counts.categories },
    { label: 'Category links', count: counts.memberships },
    { label: 'Reading progress', count: counts.chapterReadStates },
    { label: 'Reader settings', count: counts.readerPreferences },
    { label: 'Theme settings', count: counts.themePreferences },
    { label: 'Custom themes', count: counts.themes },
    { label: 'App settings', count: counts.appSettings },
    { label: 'Provider settings', count: counts.providerSettings },
  ];
}
