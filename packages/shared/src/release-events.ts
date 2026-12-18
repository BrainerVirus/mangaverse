import type { ChapterId } from './chapter.js';
import type { MangaId, ProviderId, ProviderMappingId } from './manga.js';

/**
 * Retention policy for the local release radar inbox (W4.4/B1). A calm, bounded
 * inbox: unseen news stays for a quarter, read news for a month, dismissed events
 * for two weeks, and the whole table never holds more than 500 rows (oldest
 * detection removed first). The update check prunes after it records new events;
 * no timer or background job runs.
 */
export const RELEASE_EVENT_RETENTION = {
  unseenDays: 90,
  seenDays: 30,
  dismissedDays: 14,
  maxEvents: 500,
} as const;

/** One durable new-chapter event, stored locally and carried in backups. */
export interface ReleaseEventRecord {
  readonly id: string;
  readonly mangaId: MangaId;
  readonly chapterId: ChapterId;
  readonly providerId?: ProviderId;
  readonly detectedAt: string;
  readonly seenAt?: string;
  readonly dismissedAt?: string;
}

/**
 * Durable release baseline for one (manga, provider mapping) check context
 * (W4.4/B1). The first successful update check for a mapping seeds the row and
 * records no events; later checks record only genuinely new chapters. Local-only
 * and carried in backups like release events.
 */
export interface ReleaseBaselineRecord {
  readonly mangaId: MangaId;
  readonly providerMappingId: ProviderMappingId;
  readonly baselinedAt: string;
}

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * Converts a valid ISO-8601 instant with a UTC designator or numeric offset
 * to canonical UTC `Z` form. Storage and text comparisons (sort, retention
 * cutoffs) rely on the fixed-width UTC spelling, so offsets are never stored
 * as written. Returns `undefined` for anything that is not an instant.
 */
export function normalizeReleaseEventInstant(value: unknown): string | undefined {
  if (typeof value !== 'string' || !ISO_INSTANT.test(value)) return undefined;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return undefined;
  return new Date(ms).toISOString();
}

/** True for an ISO-8601 instant with an explicit UTC designator or numeric offset. */
export function isReleaseEventInstant(value: unknown): value is string {
  return normalizeReleaseEventInstant(value) !== undefined;
}
