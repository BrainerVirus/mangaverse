import type { ChapterId } from './chapter.js';
import type { MangaId, ProviderId } from './manga.js';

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

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;

/** True for an ISO-8601 instant with an explicit UTC designator or numeric offset. */
export function isReleaseEventInstant(value: unknown): value is string {
  return typeof value === 'string' && ISO_INSTANT.test(value) && Number.isFinite(Date.parse(value));
}
