import { and, desc, eq, inArray, lt, sql } from 'drizzle-orm';
import type { AppResult } from '@app/shared';
import {
  createAppError,
  chapterReadStateKey,
  chapterRowKeyer,
  err,
  ok,
  toChapterId,
  toMangaId,
  toProviderMappingId,
  type ChapterId,
  type ChapterReadState,
  type MangaId,
  type ProviderMappingId,
  type ReadingProgress,
} from '@app/shared';
import type { AppDrizzleDb } from '../adapter.js';
import { countUnreadChapters } from '../library-unread.js';
import { withTransaction } from '../transactions.js';
import { enqueueRecordUpsert } from '../sync/local-state.js';
import { chapterReadStatePayload } from '../sync/payloads.js';
import {
  chapterReadState,
  chapterPages,
  chapters,
  libraryEntries,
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

export async function appendReadingHistory(
  db: AppDrizzleDb,
  input: {
    readonly mangaId: MangaId;
    readonly chapterId: ChapterId;
    readonly providerMappingId?: ProviderMappingId;
  },
): Promise<void> {
  const id = newId();
  const readAt = new Date().toISOString();
  await db.insert(readingHistory).values({
    id,
    mangaId: input.mangaId,
    chapterId: input.chapterId,
    readAt,
    providerMappingId: input.providerMappingId,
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

/** Every reading-history row, newest first: backup export carries the whole list. */
export async function listReadingHistory(db: AppDrizzleDb): Promise<ReadingHistoryEntry[]> {
  return db
    .select()
    .from(readingHistory)
    .orderBy(desc(readingHistory.readAt))
    .all()
    .map((row) => ({
      id: row.id,
      mangaId: toMangaId(row.mangaId),
      chapterId: toChapterId(row.chapterId),
      readAt: row.readAt,
      ...(row.providerMappingId !== null &&
      row.providerMappingId !== undefined &&
      row.providerMappingId !== ''
        ? { providerMappingId: toProviderMappingId(row.providerMappingId) }
        : {}),
    }));
}
