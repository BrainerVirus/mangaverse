import { and, asc, desc, eq, inArray, isNotNull, isNull, lt } from 'drizzle-orm';
import {
  RELEASE_EVENT_RETENTION,
  createAppError,
  err,
  normalizeReleaseEventInstant,
  ok,
  toChapterId,
  toMangaId,
  toProviderId,
  toProviderMappingId,
  type AppResult,
  type ReleaseBaselineRecord,
  type ReleaseEventRecord,
} from '@app/shared';
import type { AppDrizzleDb } from '../adapter.js';
import { readIdChunks } from '../read-id-chunks.js';
import {
  chapters,
  mangaIdentities,
  mangaProviderMappings,
  releaseBaselines,
  releaseEvents,
} from '../schema.js';
import { withTransaction } from '../transactions.js';

/** One active (not dismissed) event with the title and chapter the inbox shows. */
export interface ReleaseEventListItem extends ReleaseEventRecord {
  readonly mangaTitle: string;
  readonly chapterTitle: string;
  readonly chapterIndex: number;
  readonly chapterLanguage?: string;
}

export interface RecordReleaseEventsInput {
  readonly mangaId: string;
  readonly chapterIds: readonly string[];
  readonly providerId?: string;
  readonly detectedAt?: string;
}

export interface MarkReleaseEventsSeenInput {
  /** The events to mark; omitted marks every active unseen event. */
  readonly eventIds?: readonly string[];
  readonly seenAt?: string;
}

export interface PruneReleaseEventsInput {
  readonly now?: string;
}

export interface ReleaseBaselineKey {
  readonly mangaId: string;
  readonly providerMappingId: string;
}

export interface EnsureReleaseBaselineInput extends ReleaseBaselineKey {
  readonly baselinedAt?: string;
}

function newId(): string {
  return crypto.randomUUID();
}

function invalidInstant(field: string): AppResult<never> {
  return err(
    createAppError({
      code: 'db.release_events.invalid_instant',
      message: `Release event ${field} must be an ISO-8601 instant.`,
    }),
  );
}

function invalidBaselineInstant(): AppResult<never> {
  return err(
    createAppError({
      code: 'db.release_baselines.invalid_instant',
      message: 'Release baseline timestamp must be an ISO-8601 instant.',
    }),
  );
}

type ReleaseEventRow = typeof releaseEvents.$inferSelect;

function toRecord(row: ReleaseEventRow): ReleaseEventRecord {
  return {
    id: row.id,
    mangaId: toMangaId(row.mangaId),
    chapterId: toChapterId(row.chapterId),
    ...(row.providerId !== null && row.providerId !== '' && row.providerId !== undefined
      ? { providerId: toProviderId(row.providerId) }
      : {}),
    detectedAt: row.detectedAt,
    ...(row.seenAt !== null && row.seenAt !== undefined ? { seenAt: row.seenAt } : {}),
    ...(row.dismissedAt !== null && row.dismissedAt !== undefined
      ? { dismissedAt: row.dismissedAt }
      : {}),
  };
}

/**
 * Records a new-chapter event for each chapter that still exists under `mangaId`.
 * Idempotent per chapter: the unique chapter id means re-checking the same release
 * inserts nothing and keeps the original detection time and seen/dismissed state.
 * Local-only: no sync outbox hook (owner decision O8a/§6.2 B1).
 */
export async function recordReleaseEvents(
  db: AppDrizzleDb,
  input: RecordReleaseEventsInput,
): Promise<AppResult<{ readonly recorded: number }>> {
  const rawDetectedAt = input.detectedAt ?? new Date().toISOString();
  const detectedAt = normalizeReleaseEventInstant(rawDetectedAt);
  if (detectedAt === undefined) return invalidInstant('detectedAt');
  if (input.chapterIds.length === 0) return ok({ recorded: 0 });

  const chapterIds = [...new Set(input.chapterIds.map((id) => String(id)))];
  const owned = readIdChunks(chapterIds, (chunk) =>
    db
      .select({ id: chapters.id, providerId: chapters.providerId })
      .from(chapters)
      .where(and(eq(chapters.mangaId, input.mangaId), inArray(chapters.id, chunk)))
      .all(),
  );
  if (owned.length === 0) return ok({ recorded: 0 });

  const providerByChapterId = new Map(owned.map((row) => [row.id, row.providerId]));
  let recorded = 0;
  withTransaction(db, (tx) => {
    for (const chapterId of chapterIds) {
      if (!providerByChapterId.has(chapterId)) continue;
      const providerId = input.providerId ?? providerByChapterId.get(chapterId) ?? null;
      const inserted = tx
        .insert(releaseEvents)
        .values({
          id: newId(),
          mangaId: input.mangaId,
          chapterId,
          providerId: providerId !== null && providerId !== '' ? providerId : null,
          detectedAt,
          seenAt: null,
          dismissedAt: null,
        })
        .onConflictDoNothing({ target: releaseEvents.chapterId })
        .returning({ id: releaseEvents.id })
        .all();
      recorded += inserted.length;
    }
  });
  return ok({ recorded });
}

/** Every stored event, oldest detection first, for backup export. */
export async function listReleaseEvents(db: AppDrizzleDb): Promise<ReleaseEventRecord[]> {
  return db
    .select()
    .from(releaseEvents)
    .orderBy(asc(releaseEvents.detectedAt), asc(releaseEvents.id))
    .all()
    .map(toRecord);
}

type ReleaseBaselineRow = typeof releaseBaselines.$inferSelect;

function baselineFromRow(row: ReleaseBaselineRow): ReleaseBaselineRecord {
  return {
    mangaId: toMangaId(row.mangaId),
    providerMappingId: toProviderMappingId(row.providerMappingId),
    baselinedAt: row.baselinedAt,
  };
}

/** The baseline for one (manga, provider mapping) context, when one exists. */
export async function getReleaseBaseline(
  db: AppDrizzleDb,
  input: ReleaseBaselineKey,
): Promise<ReleaseBaselineRecord | undefined> {
  const row = db
    .select()
    .from(releaseBaselines)
    .where(
      and(
        eq(releaseBaselines.mangaId, input.mangaId),
        eq(releaseBaselines.providerMappingId, input.providerMappingId),
      ),
    )
    .get();
  return row === undefined ? undefined : baselineFromRow(row);
}

/** Every stored baseline, ordered by title then mapping, for backup export. */
export async function listReleaseBaselines(db: AppDrizzleDb): Promise<ReleaseBaselineRecord[]> {
  return db
    .select()
    .from(releaseBaselines)
    .orderBy(asc(releaseBaselines.mangaId), asc(releaseBaselines.providerMappingId))
    .all()
    .map(baselineFromRow);
}

/**
 * Establishes the durable baseline for one (manga, provider mapping) context
 * if it does not exist yet. `created` is true only for the first call, which
 * tells the update check to record no release events for that first pass.
 * Local-only: no sync outbox hook. The timestamp is normalized to UTC.
 */
export async function ensureReleaseBaseline(
  db: AppDrizzleDb,
  input: EnsureReleaseBaselineInput,
): Promise<AppResult<{ readonly created: boolean; readonly baseline: ReleaseBaselineRecord }>> {
  const rawBaselinedAt = input.baselinedAt ?? new Date().toISOString();
  const baselinedAt = normalizeReleaseEventInstant(rawBaselinedAt);
  if (baselinedAt === undefined) return invalidBaselineInstant();

  const mapping = db
    .select({ id: mangaProviderMappings.id })
    .from(mangaProviderMappings)
    .where(
      and(
        eq(mangaProviderMappings.id, input.providerMappingId),
        eq(mangaProviderMappings.mangaId, input.mangaId),
      ),
    )
    .get();
  if (mapping === undefined) {
    return err(
      createAppError({
        code: 'db.release_baselines.mapping_missing',
        message: 'Provider mapping does not belong to this title.',
      }),
    );
  }

  const outcome = withTransaction(db, (tx) => {
    const existing = tx
      .select()
      .from(releaseBaselines)
      .where(eq(releaseBaselines.providerMappingId, input.providerMappingId))
      .get();
    if (existing !== undefined && existing.mangaId === input.mangaId) {
      return { created: false, baseline: baselineFromRow(existing) };
    }
    // A mapping moved away from its old title (unmerge/merge): the old context
    // must not suppress or flood the new title's first check, so re-seed.
    if (existing !== undefined) {
      tx.delete(releaseBaselines)
        .where(eq(releaseBaselines.providerMappingId, input.providerMappingId))
        .run();
    }
    tx.insert(releaseBaselines)
      .values({
        providerMappingId: input.providerMappingId,
        mangaId: input.mangaId,
        baselinedAt,
      })
      .run();
    return {
      created: true,
      baseline: {
        mangaId: toMangaId(input.mangaId),
        providerMappingId: toProviderMappingId(input.providerMappingId),
        baselinedAt,
      },
    };
  });
  return ok(outcome);
}

/**
 * Invalidates all baselines for a title. Provider migration (apply or
 * rollback) calls this so the next check on either mapping re-seeds the
 * baseline and cannot flood the inbox with recreated chapters.
 */
export async function clearReleaseBaselinesForManga(
  db: AppDrizzleDb,
  mangaId: string,
): Promise<void> {
  db.delete(releaseBaselines).where(eq(releaseBaselines.mangaId, mangaId)).run();
}

/** Invalidates the baseline for one mapping (a mapping moved to another title). */
export async function clearReleaseBaselinesForMapping(
  db: AppDrizzleDb,
  providerMappingId: string,
): Promise<void> {
  db.delete(releaseBaselines)
    .where(eq(releaseBaselines.providerMappingId, providerMappingId))
    .run();
}

/** Active (not dismissed) events joined with their title and chapter, newest first. */
export async function listActiveReleaseEvents(db: AppDrizzleDb): Promise<ReleaseEventListItem[]> {
  const rows = db
    .select({
      event: releaseEvents,
      mangaTitle: mangaIdentities.canonicalTitle,
      chapterTitle: chapters.title,
      chapterIndex: chapters.chapterIndex,
      chapterLanguage: chapters.language,
      chapterProviderId: chapters.providerId,
    })
    .from(releaseEvents)
    .innerJoin(mangaIdentities, eq(mangaIdentities.id, releaseEvents.mangaId))
    .innerJoin(chapters, eq(chapters.id, releaseEvents.chapterId))
    .where(isNull(releaseEvents.dismissedAt))
    .orderBy(
      desc(releaseEvents.detectedAt),
      asc(mangaIdentities.canonicalTitle),
      asc(chapters.chapterIndex),
      asc(releaseEvents.id),
    )
    .all();

  return rows.map((row) => {
    const record = toRecord(row.event);
    const providerId = record.providerId ?? row.chapterProviderId ?? undefined;
    return {
      ...record,
      ...(providerId !== undefined && providerId !== ''
        ? { providerId: toProviderId(providerId) }
        : {}),
      mangaTitle: row.mangaTitle,
      chapterTitle: row.chapterTitle,
      chapterIndex: row.chapterIndex,
      ...(row.chapterLanguage !== null && row.chapterLanguage !== ''
        ? { chapterLanguage: row.chapterLanguage }
        : {}),
    };
  });
}

/** The nav badge count: active events nobody has seen yet. */
export async function countUnseenReleaseEvents(db: AppDrizzleDb): Promise<number> {
  const rows = db
    .select({ id: releaseEvents.id })
    .from(releaseEvents)
    .where(and(isNull(releaseEvents.dismissedAt), isNull(releaseEvents.seenAt)))
    .all();
  return rows.length;
}

/**
 * Marks unseen active events seen. With `eventIds` omitted every active unseen
 * event is marked; already-seen and dismissed rows keep their timestamps.
 */
export async function markReleaseEventsSeen(
  db: AppDrizzleDb,
  input: MarkReleaseEventsSeenInput = {},
): Promise<AppResult<{ readonly updated: number }>> {
  const rawSeenAt = input.seenAt ?? new Date().toISOString();
  const seenAt = normalizeReleaseEventInstant(rawSeenAt);
  if (seenAt === undefined) return invalidInstant('seenAt');
  const activeUnseen = and(isNull(releaseEvents.dismissedAt), isNull(releaseEvents.seenAt));
  if (input.eventIds !== undefined && input.eventIds.length === 0) {
    return ok({ updated: 0 });
  }
  const where =
    input.eventIds === undefined
      ? activeUnseen
      : and(activeUnseen, inArray(releaseEvents.id, input.eventIds));
  const updated = db
    .update(releaseEvents)
    .set({ seenAt })
    .where(where)
    .returning({ id: releaseEvents.id })
    .all();
  return ok({ updated: updated.length });
}

/** Dismisses one event from the active list. Repeating keeps the first dismissal time. */
export async function dismissReleaseEvent(
  db: AppDrizzleDb,
  eventId: string,
  dismissedAt?: string,
): Promise<AppResult<void>> {
  const rawAt = dismissedAt ?? new Date().toISOString();
  const at = normalizeReleaseEventInstant(rawAt);
  if (at === undefined) return invalidInstant('dismissedAt');
  const existing = db
    .select({ id: releaseEvents.id, dismissedAt: releaseEvents.dismissedAt })
    .from(releaseEvents)
    .where(eq(releaseEvents.id, eventId))
    .get();
  if (existing === undefined) {
    return err(
      createAppError({
        code: 'db.release_events.missing',
        message: 'Release event not found.',
      }),
    );
  }
  if (existing.dismissedAt !== null && existing.dismissedAt !== undefined) {
    return ok(undefined);
  }
  db.update(releaseEvents).set({ dismissedAt: at }).where(eq(releaseEvents.id, eventId)).run();
  return ok(undefined);
}

const MS_PER_DAY = 86_400_000;

function cutoff(nowMs: number, days: number): string {
  return new Date(nowMs - days * MS_PER_DAY).toISOString();
}

/**
 * Applies the retention policy (RELEASE_EVENT_RETENTION):
 * - dismissed events older than 14 days;
 * - active seen events whose seen time is older than 30 days;
 * - active unseen events detected more than 90 days ago;
 * then caps the table at 500 rows, removing the oldest detections first.
 * `now` is injectable so tests and the update check share one clock.
 */
export async function pruneReleaseEvents(
  db: AppDrizzleDb,
  input: PruneReleaseEventsInput = {},
): Promise<{ readonly pruned: number }> {
  const rawNow = input.now ?? new Date().toISOString();
  const now = normalizeReleaseEventInstant(rawNow);
  if (now === undefined) {
    throw new RangeError('Release event pruning needs a valid now instant.');
  }
  const nowMs = Date.parse(now);
  return withTransaction(db, (tx) => {
    let pruned = 0;
    const remove = (where: ReturnType<typeof and>) => {
      const rows = tx.delete(releaseEvents).where(where).returning({ id: releaseEvents.id }).all();
      pruned += rows.length;
    };
    remove(
      and(
        isNotNull(releaseEvents.dismissedAt),
        lt(releaseEvents.dismissedAt, cutoff(nowMs, RELEASE_EVENT_RETENTION.dismissedDays)),
      ),
    );
    remove(
      and(
        isNull(releaseEvents.dismissedAt),
        isNotNull(releaseEvents.seenAt),
        lt(releaseEvents.seenAt, cutoff(nowMs, RELEASE_EVENT_RETENTION.seenDays)),
      ),
    );
    remove(
      and(
        isNull(releaseEvents.dismissedAt),
        isNull(releaseEvents.seenAt),
        lt(releaseEvents.detectedAt, cutoff(nowMs, RELEASE_EVENT_RETENTION.unseenDays)),
      ),
    );

    const rows = tx
      .select({ id: releaseEvents.id })
      .from(releaseEvents)
      .orderBy(asc(releaseEvents.detectedAt), asc(releaseEvents.id))
      .all();
    const excess = rows.length - RELEASE_EVENT_RETENTION.maxEvents;
    if (excess > 0) {
      const ids = rows.slice(0, excess).map((row) => row.id);
      const removed = tx
        .delete(releaseEvents)
        .where(inArray(releaseEvents.id, ids))
        .returning({ id: releaseEvents.id })
        .all();
      pruned += removed.length;
    }
    return { pruned };
  });
}
