import { and, desc, eq, gte, inArray, lt, sql, type SQL } from 'drizzle-orm';
import type { AppResult } from '@app/shared';
import {
  createAppError,
  chapterReadStateKey,
  chapterRowKeyer,
  err,
  ok,
  readingHistoryClearSince,
  readingHistoryDayKey,
  resolveReadingRecapTimeZone,
  toChapterId,
  toMangaId,
  toProviderId,
  toProviderMappingId,
  type ChapterId,
  type ChapterReadState,
  type MangaId,
  type ProviderId,
  type ProviderMappingId,
  type ReadingHistoryClearPeriod,
  type ReadingProgress,
} from '@app/shared';
import type { AppDrizzleDb } from '../adapter.js';
import { countUnreadChapters } from '../library-unread.js';
import { withTransaction } from '../transactions.js';
import { enqueueRecordUpsert } from '../sync/local-state.js';
import { chapterReadStatePayload } from '../sync/payloads.js';
import { foldTitleForSearch } from '../title-fold.js';
import { TITLE_SEARCH_SQL_FUNCTION } from '../sqlite-functions.js';
import {
  chapterReadState,
  chapterPages,
  chapters,
  libraryEntries,
  mangaIdentities,
  mangaProviderMappings,
  readingHistory,
} from '../schema.js';

function newId(): string {
  return crypto.randomUUID();
}

export async function upsertChapterReadState(
  db: AppDrizzleDb,
  input: ChapterReadState,
): Promise<AppResult<void>> {
  const chapter = db
    .select({
      id: chapters.id,
      mangaId: chapters.mangaId,
      providerMappingId: chapters.providerMappingId,
      providerChapterId: chapters.providerChapterId,
      releaseId: chapters.releaseId,
    })
    .from(chapters)
    .where(eq(chapters.id, input.chapterId))
    .get();
  if (chapter === undefined) {
    return err(
      createAppError({ code: 'db.read_state.chapter_missing', message: 'Chapter does not exist.' }),
    );
  }
  if (chapter.mangaId !== input.mangaId) {
    return err(
      createAppError({
        code: 'db.read_state.manga_chapter_mismatch',
        message: 'Chapter does not belong to the given manga.',
      }),
    );
  }

  const now = new Date().toISOString();
  withTransaction(db, (tx) => {
    tx.insert(chapterReadState)
      .values({
        chapterId: input.chapterId,
        mangaId: input.mangaId,
        providerMappingId: input.providerMappingId,
        readPercent: input.progress.readPercent,
        lastPageIndex: input.progress.lastPageIndex,
        completed: input.progress.completed,
        startedAt: input.progress.startedAt,
        updatedAt: input.progress.updatedAt ?? now,
      })
      .onConflictDoUpdate({
        target: chapterReadState.chapterId,
        // Atomic guard for concurrent tabs/reloads: a stale event must not move
        // progress backwards, even though the reader also has an in-memory chain.
        setWhere: sql`(
          ${chapterReadState.updatedAt} IS NULL
          OR ${chapterReadState.updatedAt} = ''
          OR excluded.updated_at > ${chapterReadState.updatedAt}
          OR (
            excluded.updated_at = ${chapterReadState.updatedAt}
            AND (
              excluded.last_page_index > ${chapterReadState.lastPageIndex}
              OR (
                excluded.last_page_index = ${chapterReadState.lastPageIndex}
                AND (
                  excluded.read_percent > ${chapterReadState.readPercent}
                  OR (
                    excluded.read_percent = ${chapterReadState.readPercent}
                    AND excluded.completed > ${chapterReadState.completed}
                  )
                )
              )
            )
          )
        )`,
        set: {
          mangaId: input.mangaId,
          providerMappingId: input.providerMappingId,
          readPercent: input.progress.readPercent,
          lastPageIndex: input.progress.lastPageIndex,
          completed: input.progress.completed,
          startedAt: input.progress.startedAt,
          updatedAt: input.progress.updatedAt ?? now,
        },
      })
      .run();
    enqueueChapterReadState(tx, chapter);
  });

  return ok(undefined);
}

/**
 * Records the chapter's portable read state keyed by mapping + stable release id, so a
 * second device can attach it once its own chapter rows exist (spec: state may arrive
 * before its chapter). The raw request id is only a fallback for an unresolved legacy
 * row; a chapter with neither cannot be keyed and is skipped.
 */
function enqueueChapterReadState(
  tx: AppDrizzleDb,
  chapter: {
    readonly id: string;
    readonly providerMappingId: string;
    readonly providerChapterId: string | null;
    readonly releaseId?: string | null;
  },
): void {
  const stableReleaseId =
    chapter.releaseId !== null && chapter.releaseId !== undefined && chapter.releaseId !== ''
      ? chapter.releaseId
      : chapter.providerChapterId;
  if (stableReleaseId === null || stableReleaseId === undefined || stableReleaseId === '') return;
  const mapping = tx
    .select()
    .from(mangaProviderMappings)
    .where(eq(mangaProviderMappings.id, chapter.providerMappingId))
    .get();
  if (mapping === undefined) return;
  const row = tx
    .select()
    .from(chapterReadState)
    .where(eq(chapterReadState.chapterId, chapter.id))
    .get();
  if (row === undefined) return;
  const payload = chapterReadStatePayload(
    row,
    {
      providerChapterId: chapter.providerChapterId,
      releaseId: chapter.releaseId ?? null,
      providerId: mapping.providerId,
    },
    { providerId: mapping.providerId, providerMangaId: mapping.providerMangaId },
  );
  if (payload === undefined) return;
  // The record key is the stable release; the payload keeps the raw request id
  // so a device attaches it to the chapter row its own provider response names.
  enqueueRecordUpsert(
    tx,
    'chapter_read_state',
    chapterReadStateKey(mapping.providerId, mapping.providerMangaId, stableReleaseId),
    payload,
  );
}

/**
 * Recomputes the library badge from durable read state instead of decrementing
 * it: marking previous chapters or unmarking one keeps the same count truthful.
 * Scoped to the chapter's provider mapping so another mapping can never change
 * this mapping's unread count, even when both come from the same provider, and to
 * the languages the title is read in.
 */
export async function refreshLibraryUnreadCount(
  db: AppDrizzleDb,
  mangaId: MangaId,
  providerMappingId?: ProviderMappingId,
): Promise<number> {
  const unreadCount = countUnreadChapters(db, mangaId, providerMappingId);
  await db.update(libraryEntries).set({ unreadCount }).where(eq(libraryEntries.mangaId, mangaId));
  return unreadCount;
}

/**
 * Recomputes the badge after a reader-driven natural completion, where only the
 * chapter's own mapping count may change.
 */
export async function refreshLibraryUnreadCountForChapter(
  db: AppDrizzleDb,
  chapterId: ChapterId,
): Promise<number | undefined> {
  const chapter = db
    .select({ mangaId: chapters.mangaId, providerMappingId: chapters.providerMappingId })
    .from(chapters)
    .where(eq(chapters.id, chapterId))
    .get();
  if (chapter === undefined) return undefined;
  return refreshLibraryUnreadCount(
    db,
    toMangaId(chapter.mangaId),
    toProviderMappingId(chapter.providerMappingId),
  );
}

interface CompletionTarget {
  readonly id: ChapterId;
  readonly mangaId: MangaId;
  readonly providerMappingId: ProviderMappingId;
}

/**
 * Explicit mark read/unread for one release. The upsert is guarded by timestamp,
 * so this wins over an older progress write, while a newer progress write still
 * wins over it.
 */
async function writeCompletion(
  db: AppDrizzleDb,
  chapter: CompletionTarget,
  completed: boolean,
): Promise<void> {
  const pageCount =
    db
      .select({ count: sql<number>`count(*)` })
      .from(chapterPages)
      .where(eq(chapterPages.chapterId, chapter.id))
      .get()?.count ?? 0;
  const existing = await getChapterReadState(db, chapter.id);
  const now = new Date().toISOString();
  // The upsert guard only accepts an equal-timestamp write when completion or
  // progress moves forward, so marking a chapter unread in the same millisecond
  // as marking it read would be dropped. An explicit action must always win.
  const existingStamp = existing?.progress.updatedAt;
  const existingMs = existingStamp === undefined ? Number.NaN : Date.parse(existingStamp);
  const updatedAt =
    Number.isFinite(existingMs) && existingMs >= Date.parse(now)
      ? new Date(existingMs + 1).toISOString()
      : now;

  await upsertChapterReadState(db, {
    chapterId: chapter.id,
    mangaId: chapter.mangaId,
    providerMappingId: chapter.providerMappingId,
    progress: {
      completed,
      lastPageIndex: completed ? Math.max(0, pageCount - 1) : 0,
      readPercent: completed ? 100 : 0,
      startedAt: existing?.progress.startedAt ?? now,
      updatedAt,
    },
  });
}

/** The other releases of a chapter that were read, in any language: its row is read while one is. */
function otherReadReleases(
  db: AppDrizzleDb,
  chapter: CompletionTarget & { readonly index: number },
): ChapterId[] {
  const sameNumber = db
    .select({
      id: chapters.id,
      title: chapters.title,
      index: chapters.chapterIndex,
      volume: chapters.volume,
      language: chapters.language,
      completed: chapterReadState.completed,
    })
    .from(chapters)
    .leftJoin(chapterReadState, eq(chapterReadState.chapterId, chapters.id))
    .where(
      and(
        eq(chapters.mangaId, chapter.mangaId),
        eq(chapters.providerMappingId, chapter.providerMappingId),
        eq(chapters.chapterIndex, chapter.index),
      ),
    )
    .all()
    .map(({ id, volume, ...row }) => ({
      ...row,
      id: toChapterId(id),
      ...(volume === null || volume === '' ? {} : { volume }),
    }));
  const keyOf = chapterRowKeyer(sameNumber);
  const own = sameNumber.find(({ id }) => id === chapter.id);
  if (own === undefined) return [];
  return sameNumber
    .filter((row) => row !== own && row.completed === true && keyOf(row) === keyOf(own))
    .map(({ id }) => id);
}

/**
 * Marks a chapter read or unread, from the reader or the title page. Reading one release reads the
 * chapter, so marking it unread clears every release that was read, whatever its language.
 */
export async function setChapterCompleted(
  db: AppDrizzleDb,
  chapterId: ChapterId,
  completed: boolean,
): Promise<AppResult<void>> {
  const row = db
    .select({
      mangaId: chapters.mangaId,
      providerMappingId: chapters.providerMappingId,
      index: chapters.chapterIndex,
    })
    .from(chapters)
    .where(eq(chapters.id, chapterId))
    .get();
  if (row === undefined) {
    return err(
      createAppError({ code: 'db.read_state.chapter_missing', message: 'Chapter does not exist.' }),
    );
  }
  const chapter = {
    id: chapterId,
    mangaId: toMangaId(row.mangaId),
    providerMappingId: toProviderMappingId(row.providerMappingId),
    index: row.index,
  };

  const others = completed ? [] : otherReadReleases(db, chapter);
  for (const id of [chapterId, ...others]) {
    // oxlint-disable-next-line react-doctor/async-await-in-loop -- one row per release against the browser-SQLite runtime; parallel writes would contend for the same write lock
    await writeCompletion(db, { ...chapter, id }, completed);
  }
  await refreshLibraryUnreadCount(db, chapter.mangaId, chapter.providerMappingId);
  return ok(undefined);
}

/** Marks every earlier chapter of the same provider mapping read in one pass. */
export async function markPreviousChaptersCompleted(
  db: AppDrizzleDb,
  chapterId: ChapterId,
): Promise<AppResult<{ readonly updated: number }>> {
  const chapter = db
    .select({
      mangaId: chapters.mangaId,
      providerMappingId: chapters.providerMappingId,
      chapterIndex: chapters.chapterIndex,
    })
    .from(chapters)
    .where(eq(chapters.id, chapterId))
    .get();
  if (chapter === undefined) {
    return err(
      createAppError({ code: 'db.read_state.chapter_missing', message: 'Chapter does not exist.' }),
    );
  }

  const previous = db
    .select({ id: chapters.id, providerMappingId: chapters.providerMappingId })
    .from(chapters)
    .where(
      and(
        eq(chapters.mangaId, chapter.mangaId),
        lt(chapters.chapterIndex, chapter.chapterIndex),
        eq(chapters.providerMappingId, chapter.providerMappingId),
      ),
    )
    .all();
  if (previous.length > 0) {
    const ids = previous.map((row) => row.id);
    const pageCounts = new Map(
      db
        .select({ chapterId: chapterPages.chapterId, count: sql<number>`count(*)` })
        .from(chapterPages)
        .where(inArray(chapterPages.chapterId, ids))
        .groupBy(chapterPages.chapterId)
        .all()
        .map((row) => [row.chapterId, row.count]),
    );
    const existing = new Map(
      db
        .select({ chapterId: chapterReadState.chapterId, startedAt: chapterReadState.startedAt })
        .from(chapterReadState)
        .where(inArray(chapterReadState.chapterId, ids))
        .all()
        .map((row) => [row.chapterId, row.startedAt]),
    );
    const now = new Date().toISOString();

    for (const row of previous) {
      // oxlint-disable-next-line react-doctor/async-await-in-loop -- one row per chapter against the browser-SQLite runtime; parallel writes would contend for the same write lock
      await upsertChapterReadState(db, {
        chapterId: toChapterId(row.id),
        mangaId: toMangaId(chapter.mangaId),
        providerMappingId: toProviderMappingId(row.providerMappingId),
        progress: {
          completed: true,
          lastPageIndex: Math.max(0, (pageCounts.get(row.id) ?? 0) - 1),
          readPercent: 100,
          startedAt: existing.get(row.id) || now,
          updatedAt: now,
        },
      });
    }
  }

  await refreshLibraryUnreadCount(
    db,
    toMangaId(chapter.mangaId),
    toProviderMappingId(chapter.providerMappingId),
  );
  return ok({ updated: previous.length });
}

function mapChapterReadState(row: typeof chapterReadState.$inferSelect): ChapterReadState {
  const progress: ReadingProgress = {
    readPercent: row.readPercent,
    lastPageIndex: row.lastPageIndex,
    completed: row.completed,
    ...(row.startedAt !== null && row.startedAt !== undefined && row.startedAt !== ''
      ? { startedAt: row.startedAt }
      : {}),
    ...(row.updatedAt !== null && row.updatedAt !== undefined && row.updatedAt !== ''
      ? { updatedAt: row.updatedAt }
      : {}),
  };

  return {
    chapterId: toChapterId(row.chapterId),
    mangaId: toMangaId(row.mangaId),
    progress,
    ...(row.providerMappingId !== null &&
    row.providerMappingId !== undefined &&
    row.providerMappingId !== ''
      ? { providerMappingId: toProviderMappingId(row.providerMappingId) }
      : {}),
  };
}

export async function getChapterReadState(
  db: AppDrizzleDb,
  chapterId: ChapterId,
): Promise<ChapterReadState | undefined> {
  const row = db
    .select()
    .from(chapterReadState)
    .where(eq(chapterReadState.chapterId, chapterId))
    .get();
  if (row === undefined) return undefined;
  return mapChapterReadState(row);
}

export async function listChapterReadStates(db: AppDrizzleDb): Promise<ChapterReadState[]> {
  return db.select().from(chapterReadState).all().map(mapChapterReadState);
}

/** Read states for a whole title, so the detail chapter list needs one query, not one per row. */
export async function listChapterReadStatesForManga(
  db: AppDrizzleDb,
  mangaId: MangaId,
): Promise<ChapterReadState[]> {
  return db
    .select()
    .from(chapterReadState)
    .where(eq(chapterReadState.mangaId, mangaId))
    .all()
    .map(mapChapterReadState);
}

const MS_PER_UTC_DAY = 86_400_000;
const DEFAULT_HISTORY_LIMIT = 500;
const MAX_HISTORY_LIMIT = 2_000;
const DELETE_HISTORY_CHUNK_SIZE = 500;

function utcDayBounds(
  instant: string,
): { readonly start: string; readonly end: string } | undefined {
  const parsed = new Date(instant);
  if (!Number.isFinite(parsed.getTime())) return undefined;
  const startMs = Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate());
  return {
    start: new Date(startMs).toISOString(),
    end: new Date(startMs + MS_PER_UTC_DAY).toISOString(),
  };
}

/**
 * Records a reading-history entry for a chapter. Repeated saves for the same chapter
 * on the same UTC day update the existing entry instead of stacking duplicate rows.
 */
export async function appendReadingHistory(
  db: AppDrizzleDb,
  input: {
    readonly mangaId: MangaId;
    readonly chapterId: ChapterId;
    readonly providerMappingId?: ProviderMappingId;
    /** Optional ISO instant override; defaults to now. */
    readonly readAt?: string;
  },
): Promise<void> {
  const readAt = input.readAt ?? new Date().toISOString();
  const bounds = utcDayBounds(readAt);

  withTransaction(db, (tx) => {
    if (bounds !== undefined) {
      const existing = tx
        .select({
          id: readingHistory.id,
          readAt: readingHistory.readAt,
          providerMappingId: readingHistory.providerMappingId,
        })
        .from(readingHistory)
        .where(
          and(
            eq(readingHistory.mangaId, input.mangaId),
            eq(readingHistory.chapterId, input.chapterId),
            gte(readingHistory.readAt, bounds.start),
            lt(readingHistory.readAt, bounds.end),
          ),
        )
        .orderBy(desc(readingHistory.readAt), desc(readingHistory.id))
        .limit(1)
        .get();
      if (existing !== undefined) {
        const nextReadAt = readAt > existing.readAt ? readAt : existing.readAt;
        const nextMappingId = input.providerMappingId ?? existing.providerMappingId;
        if (nextReadAt !== existing.readAt || nextMappingId !== existing.providerMappingId) {
          tx.update(readingHistory)
            .set({ readAt: nextReadAt, providerMappingId: nextMappingId })
            .where(eq(readingHistory.id, existing.id))
            .run();
        }
        return;
      }
    }

    tx.insert(readingHistory)
      .values({
        id: newId(),
        mangaId: input.mangaId,
        chapterId: input.chapterId,
        readAt,
        providerMappingId: input.providerMappingId,
      })
      .run();
  });
}

export async function listRecentReadingHistory(
  db: AppDrizzleDb,
  limit: number,
): Promise<
  { readonly mangaId: MangaId; readonly chapterId: ChapterId; readonly readAt: string }[]
> {
  const rows = db
    .select()
    .from(readingHistory)
    .orderBy(desc(readingHistory.readAt))
    .limit(limit)
    .all();
  return rows.map((r) => ({
    mangaId: toMangaId(r.mangaId),
    chapterId: toChapterId(r.chapterId),
    readAt: r.readAt,
  }));
}

export interface ReadingHistoryEntry {
  readonly id: string;
  readonly mangaId: MangaId;
  readonly chapterId: ChapterId;
  readonly readAt: string;
  readonly providerMappingId?: ProviderMappingId;
}

function toReadingHistoryEntry(row: typeof readingHistory.$inferSelect): ReadingHistoryEntry {
  return {
    id: row.id,
    mangaId: toMangaId(row.mangaId),
    chapterId: toChapterId(row.chapterId),
    readAt: row.readAt,
    ...(row.providerMappingId !== null && row.providerMappingId !== ''
      ? { providerMappingId: toProviderMappingId(row.providerMappingId) }
      : {}),
  };
}

/** Every reading-history row, newest first: backup export carries the whole list. */
export async function listReadingHistory(db: AppDrizzleDb): Promise<ReadingHistoryEntry[]> {
  return db
    .select()
    .from(readingHistory)
    .orderBy(desc(readingHistory.readAt))
    .all()
    .map(toReadingHistoryEntry);
}

export interface ReadingHistoryListItem {
  /** Primary row id (newest underlying row when legacy same-day saves collapse). */
  readonly id: string;
  /** Every underlying `reading_history.id` collapsed into this chapter-day item. */
  readonly rowIds: readonly string[];
  readonly mangaId: MangaId;
  readonly mangaTitle: string;
  readonly coverImageUrl?: string;
  readonly customCover?: boolean;
  readonly providerId?: ProviderId;
  readonly providerMappingId?: ProviderMappingId;
  readonly chapterId: ChapterId;
  readonly chapterTitle?: string;
  readonly chapterIndex?: number;
  readonly readAt: string;
}

export interface ReadingHistoryQuery {
  /** Case-insensitive title search against canonical and alternative titles. */
  readonly query?: string;
  /** IANA time zone used to collapse repeated saves of one chapter on one local day. */
  readonly timeZone?: string;
  /** Max collapsed chapter-day items returned (default 500, capped at 2000). */
  readonly limit?: number;
  /** Zero-based pagination offset over the collapsed items (default 0). */
  readonly offset?: number;
}

export interface ReadingHistoryQueryResult {
  readonly items: readonly ReadingHistoryListItem[];
  readonly total: number;
  readonly hasMore: boolean;
}

export interface DeleteReadingHistoryResult {
  readonly deleted: number;
  /**
   * The rows that were removed, for Undo (`restoreReadingHistoryEntries`). Empty after clearing
   * `all`, which asks first instead of offering a way back.
   */
  readonly rows: readonly ReadingHistoryEntry[];
}

export interface ClearReadingHistoryInput {
  readonly period: ReadingHistoryClearPeriod;
  /** IANA time zone for the `today` boundary; defaults to the host's resolved zone. */
  readonly timeZone?: string;
  /** Clock override (ISO instant) for tests and deterministic reads. */
  readonly now?: string;
}

function foldedHistoryTitle(column: SQL): SQL {
  return sql`${sql.raw(TITLE_SEARCH_SQL_FUNCTION)}(${column})`;
}

function historyQueryCondition(query: string | undefined): SQL | undefined {
  const trimmed = query?.trim() ?? '';
  if (trimmed.length === 0) return undefined;
  const needle = foldTitleForSearch(trimmed);
  return sql`(
    instr(${foldedHistoryTitle(sql`${mangaIdentities.canonicalTitle}`)}, ${needle}) > 0
    OR EXISTS (
      SELECT 1 FROM manga_titles title
      WHERE title.manga_id = ${readingHistory.mangaId}
        AND instr(${foldedHistoryTitle(sql`title.value`)}, ${needle}) > 0
    )
  )`;
}

function resolveHistoryCover(
  coverImageUrl: string | null,
  userOverridesJson: Record<string, unknown> | null,
): { readonly coverImageUrl?: string; readonly customCover?: boolean } {
  const override =
    typeof userOverridesJson?.['coverImageUrl'] === 'string'
      ? userOverridesJson['coverImageUrl'].trim()
      : '';
  if (override.length > 0) {
    return { coverImageUrl: override, customCover: true };
  }
  const regular = coverImageUrl?.trim() ?? '';
  if (regular.length > 0) {
    return { coverImageUrl: regular };
  }
  return {};
}

/**
 * Chronological reading history enriched with title, cover and chapter metadata.
 * Legacy rows written multiple times for one chapter on the same local day are
 * collapsed when read (never rewritten), keeping every underlying row id so
 * deleting an item removes all of its collapsed rows.
 */
export async function queryReadingHistory(
  db: AppDrizzleDb,
  input: ReadingHistoryQuery = {},
): Promise<ReadingHistoryQueryResult> {
  const timeZone = resolveReadingRecapTimeZone(input.timeZone);
  const limit = Math.min(
    MAX_HISTORY_LIMIT,
    Math.max(1, Math.trunc(input.limit ?? DEFAULT_HISTORY_LIMIT)),
  );
  const offset = Math.max(0, Math.trunc(input.offset ?? 0));
  const where = historyQueryCondition(input.query);

  const baseQuery = db
    .select({
      id: readingHistory.id,
      mangaId: readingHistory.mangaId,
      chapterId: readingHistory.chapterId,
      readAt: readingHistory.readAt,
      providerMappingId: readingHistory.providerMappingId,
      mangaTitle: mangaIdentities.canonicalTitle,
      coverImageUrl: mangaIdentities.coverImageUrl,
      userOverridesJson: mangaIdentities.userOverridesJson,
      chapterTitle: chapters.title,
      chapterIndex: chapters.chapterIndex,
      chapterProviderId: chapters.providerId,
      mappingProviderId: mangaProviderMappings.providerId,
    })
    .from(readingHistory)
    .innerJoin(mangaIdentities, eq(mangaIdentities.id, readingHistory.mangaId))
    .leftJoin(chapters, eq(chapters.id, readingHistory.chapterId))
    .leftJoin(
      mangaProviderMappings,
      eq(
        mangaProviderMappings.id,
        sql`coalesce(${readingHistory.providerMappingId}, ${mangaIdentities.defaultProviderMappingId})`,
      ),
    );

  const rows = (where === undefined ? baseQuery : baseQuery.where(where))
    .orderBy(desc(readingHistory.readAt), desc(readingHistory.id))
    .all();

  const collapsed: {
    readonly item: Omit<ReadingHistoryListItem, 'rowIds'>;
    readonly rowIds: string[];
  }[] = [];
  const byChapterDay = new Map<string, number>();

  for (const row of rows) {
    const dayKey = readingHistoryDayKey(row.readAt, timeZone) || row.readAt.slice(0, 10);
    const key = `${row.mangaId}\u0000${row.chapterId}\u0000${dayKey}`;
    const existingIndex = byChapterDay.get(key);
    if (existingIndex !== undefined) {
      collapsed[existingIndex]!.rowIds.push(row.id);
      continue;
    }

    const cover = resolveHistoryCover(row.coverImageUrl, row.userOverridesJson);
    const providerIdRaw = row.chapterProviderId ?? row.mappingProviderId;
    const chapterTitleTrimmed = row.chapterTitle?.trim();

    byChapterDay.set(key, collapsed.length);
    collapsed.push({
      item: {
        id: row.id,
        mangaId: toMangaId(row.mangaId),
        mangaTitle: row.mangaTitle,
        ...cover,
        ...(providerIdRaw !== null && providerIdRaw !== undefined && providerIdRaw !== ''
          ? { providerId: toProviderId(providerIdRaw) }
          : {}),
        ...(row.providerMappingId !== null &&
        row.providerMappingId !== undefined &&
        row.providerMappingId !== ''
          ? { providerMappingId: toProviderMappingId(row.providerMappingId) }
          : {}),
        chapterId: toChapterId(row.chapterId),
        ...(chapterTitleTrimmed !== undefined && chapterTitleTrimmed.length > 0
          ? { chapterTitle: chapterTitleTrimmed }
          : {}),
        ...(row.chapterIndex !== null && row.chapterIndex !== undefined
          ? { chapterIndex: row.chapterIndex }
          : {}),
        readAt: row.readAt,
      },
      rowIds: [row.id],
    });
  }

  const total = collapsed.length;
  const page = collapsed.slice(offset, offset + limit).map(({ item, rowIds }) => ({
    ...item,
    rowIds,
  }));

  return {
    items: page,
    total,
    hasMore: offset + page.length < total,
  };
}

/**
 * Deletes specific reading-history rows by id.
 * Never alters `chapter_read_state` or `library_entries`.
 */
export async function deleteReadingHistoryEntries(
  db: AppDrizzleDb,
  ids: readonly string[],
): Promise<DeleteReadingHistoryResult> {
  const uniqueIds = [...new Set(ids.filter((value) => value.length > 0))];
  if (uniqueIds.length === 0) return { deleted: 0, rows: [] };

  const rows: ReadingHistoryEntry[] = [];
  withTransaction(db, (tx) => {
    for (let offset = 0; offset < uniqueIds.length; offset += DELETE_HISTORY_CHUNK_SIZE) {
      const chunk = uniqueIds.slice(offset, offset + DELETE_HISTORY_CHUNK_SIZE);
      const existing = tx
        .select()
        .from(readingHistory)
        .where(inArray(readingHistory.id, chunk))
        .all();
      if (existing.length === 0) continue;
      tx.delete(readingHistory).where(inArray(readingHistory.id, chunk)).run();
      rows.push(...existing.map(toReadingHistoryEntry));
    }
  });
  return { deleted: rows.length, rows };
}

/**
 * Puts removed reading-history rows back exactly as they were (Undo). A row that is there again,
 * or whose title has since left the database, is skipped.
 */
export async function restoreReadingHistoryEntries(
  db: AppDrizzleDb,
  rows: readonly ReadingHistoryEntry[],
): Promise<{ readonly restored: number }> {
  let restored = 0;
  withTransaction(db, (tx) => {
    for (let offset = 0; offset < rows.length; offset += DELETE_HISTORY_CHUNK_SIZE) {
      const chunk = rows.slice(offset, offset + DELETE_HISTORY_CHUNK_SIZE);
      const known = new Set(
        tx
          .select({ id: mangaIdentities.id })
          .from(mangaIdentities)
          .where(inArray(mangaIdentities.id, [...new Set(chunk.map((row) => row.mangaId))]))
          .all()
          .map((row) => row.id),
      );
      for (const row of chunk) {
        if (!known.has(row.mangaId)) continue;
        const inserted = tx
          .insert(readingHistory)
          .values(row)
          .onConflictDoNothing()
          .returning({ id: readingHistory.id })
          .all();
        restored += inserted.length;
      }
    }
  });
  return { restored };
}

/**
 * Clears reading-history rows inside `period` (`hour`, `today`, `7d`, `30d`, or `all`).
 * Never alters `chapter_read_state` or `library_entries`.
 */
export async function clearReadingHistory(
  db: AppDrizzleDb,
  input: ClearReadingHistoryInput,
): Promise<DeleteReadingHistoryResult> {
  const now = input.now === undefined ? new Date() : new Date(input.now);
  const since = readingHistoryClearSince(now, input.period, input.timeZone);

  let deleted = 0;
  let rows: readonly ReadingHistoryEntry[] = [];
  withTransaction(db, (tx) => {
    if (since === undefined) {
      const countRow = tx
        .select({ count: sql<number>`count(*)` })
        .from(readingHistory)
        .get();
      deleted = countRow?.count ?? 0;
      if (deleted > 0) {
        tx.delete(readingHistory).run();
      }
      return;
    }

    rows = tx
      .select()
      .from(readingHistory)
      .where(gte(readingHistory.readAt, since))
      .all()
      .map(toReadingHistoryEntry);
    deleted = rows.length;
    if (deleted > 0) {
      tx.delete(readingHistory).where(gte(readingHistory.readAt, since)).run();
    }
  });
  return { deleted, rows };
}
