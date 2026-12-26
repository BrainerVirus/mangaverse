import { eq, inArray, sql } from 'drizzle-orm';
import type { ChapterId, LibraryEntry, LibraryEntryId, ProviderMappingId } from '@app/shared';
import {
  languageRank,
  normalizeChapterLanguage,
  toChapterId,
  toProviderMappingId,
} from '@app/shared';
import type { AppDrizzleDb } from '../adapter.js';
import { getLibraryUnreadCounts } from '../library-unread.js';
import { titleLanguageFilter } from '../title-languages.js';
import { readIdChunks } from '../read-id-chunks.js';
import { withTransaction } from '../transactions.js';
import {
  chapterPages,
  chapterReadState,
  chapters,
  libraryEntries,
  mangaIdentities,
} from '../schema.js';

export interface LibraryChapterRef {
  readonly id: ChapterId;
  readonly providerMappingId: ProviderMappingId;
  readonly title: string;
  readonly index: number;
  /** When the provider released the chapter, when it says so. */
  readonly publishedAt?: string;
  /** First time the chapter was persisted; `updatedAt` is a sync stamp, not a change. */
  readonly addedAt?: string;
}

export interface LibraryChapterStats {
  readonly chapterCount: number;
  readonly unreadCount: number;
  readonly latestChapter?: LibraryChapterRef;
  readonly lastReadChapter?: LibraryChapterRef;
  readonly lastReadAt?: string;
  /** Where reading stopped in `lastReadChapter`; absent when only the chapter is known. */
  readonly lastReadPosition?: LibraryReadPosition;
}

export interface LibraryReadPosition {
  /** 1-based page, never past `pageCount`. */
  readonly page: number;
  /** Absent until the chapter's page list has been stored. */
  readonly pageCount?: number;
  readonly percent: number;
}

interface ChapterRow {
  readonly id: string;
  readonly mangaId: string;
  readonly providerMappingId: string;
  readonly language: string | null;
  readonly title: string;
  readonly index: number;
  readonly publishedAt: string | null;
  readonly createdAt: string | null;
}

function toChapterRef(row: ChapterRow): LibraryChapterRef {
  return {
    id: toChapterId(row.id),
    providerMappingId: toProviderMappingId(row.providerMappingId),
    title: row.title,
    index: row.index,
    ...(row.publishedAt !== null && row.publishedAt !== '' ? { publishedAt: row.publishedAt } : {}),
    ...(row.createdAt !== null && row.createdAt !== '' ? { addedAt: row.createdAt } : {}),
  };
}

/** The highest number, in the first of `languages` it exists in. */
function newestByIndex(
  rows: readonly ChapterRow[],
  languages: readonly string[],
): ChapterRow | undefined {
  const rankOf = (row: ChapterRow) =>
    languageRank(normalizeChapterLanguage(row.language), languages);
  return rows.reduce<ChapterRow | undefined>(
    (best, row) =>
      best === undefined ||
      row.index > best.index ||
      (row.index === best.index && rankOf(row) < rankOf(best))
        ? row
        : best,
    undefined,
  );
}

/**
 * Live chapter stats for library entries, one grouped read instead of a query
 * per title. Counts are in chapters, not releases (`getLibraryUnreadCounts`);
 * `lastReadAt` is the progress event time, so metadata edits cannot reorder
 * "continue reading". `languages` picks the release `latestChapter` names, first choice first.
 */
export async function getLibraryChapterStats(
  db: AppDrizzleDb,
  entries: readonly LibraryEntry[],
  languages: readonly string[] = [],
  languagesByEntry?: Readonly<Record<string, readonly string[]>>,
): Promise<Map<LibraryEntryId, LibraryChapterStats>> {
  const stats = new Map<LibraryEntryId, LibraryChapterStats>();
  if (entries.length === 0) return stats;

  const mangaIds = entries.map((entry) => entry.mangaId);
  const chapterRows = readIdChunks(mangaIds, (chunk) =>
    db
      .select({
        id: chapters.id,
        mangaId: chapters.mangaId,
        providerMappingId: chapters.providerMappingId,
        language: chapters.language,
        title: chapters.title,
        index: chapters.chapterIndex,
        publishedAt: chapters.publishedAt,
        createdAt: chapters.createdAt,
      })
      .from(chapters)
      .where(inArray(chapters.mangaId, chunk))
      .all(),
  );

  const readRows = readIdChunks(
    chapterRows.map((row) => row.id),
    (chunk) =>
      db
        .select({
          chapterId: chapterReadState.chapterId,
          readPercent: chapterReadState.readPercent,
          lastPageIndex: chapterReadState.lastPageIndex,
          updatedAt: chapterReadState.updatedAt,
        })
        .from(chapterReadState)
        .where(inArray(chapterReadState.chapterId, chunk))
        .all(),
  );
  const readStateByChapterId = new Map(readRows.map((row) => [row.chapterId, row]));

  const pageCountByChapterId = new Map(
    readIdChunks(
      entries.flatMap((entry) => entry.lastReadChapterId ?? []),
      (chunk) =>
        db
          .select({ chapterId: chapterPages.chapterId, count: sql<number>`count(*)` })
          .from(chapterPages)
          .where(inArray(chapterPages.chapterId, chunk))
          .groupBy(chapterPages.chapterId)
          .all(),
    ).map((row) => [row.chapterId, row.count]),
  );

  const identityByMangaId = new Map(
    readIdChunks(mangaIds, (chunk) =>
      db
        .select({
          id: mangaIdentities.id,
          defaultProviderMappingId: mangaIdentities.defaultProviderMappingId,
          preferredChapterSourceId: mangaIdentities.preferredChapterSourceId,
          chapterSelectionJson: mangaIdentities.chapterSelectionJson,
        })
        .from(mangaIdentities)
        .where(inArray(mangaIdentities.id, chunk))
        .all(),
    ).map((row) => [row.id, row]),
  );

  const counts = getLibraryUnreadCounts(db, entries);
  const chaptersByMangaId = new Map<string, ChapterRow[]>();
  for (const row of chapterRows) {
    const list = chaptersByMangaId.get(row.mangaId);
    if (list === undefined) chaptersByMangaId.set(row.mangaId, [row]);
    else list.push(row);
  }

  for (const entry of entries) {
    const all = chaptersByMangaId.get(entry.mangaId) ?? [];
    const identity = identityByMangaId.get(entry.mangaId);
    const isChosen = titleLanguageFilter(identity?.chapterSelectionJson);
    const eligible = all.filter((row) => isChosen(row.language));
    const sourceMappingId =
      entry.activeProviderMappingId ??
      identity?.preferredChapterSourceId ??
      identity?.defaultProviderMappingId;
    // A freshly switched provider has no local chapters yet; fall back to every
    // mapping so the title still shows its known chapters instead of zero.
    const scoped = eligible.filter((row) => row.providerMappingId === sourceMappingId);
    const rows = scoped.length > 0 ? scoped : eligible;

    const entryLanguages = languagesByEntry?.[entry.id] ?? languages;
    const latest = newestByIndex(rows, entryLanguages);
    const lastReadChapter = all.find((row) => row.id === entry.lastReadChapterId);
    const position =
      lastReadChapter === undefined ? undefined : readStateByChapterId.get(lastReadChapter.id);
    const pageCount =
      lastReadChapter === undefined ? undefined : pageCountByChapterId.get(lastReadChapter.id);
    const readAt = all.reduce((max, row) => {
      const updatedAt = readStateByChapterId.get(row.id)?.updatedAt ?? '';
      return updatedAt > max ? updatedAt : max;
    }, '');

    stats.set(entry.id, {
      chapterCount: counts.get(entry.id)?.chapterCount ?? 0,
      unreadCount: counts.get(entry.id)?.unreadCount ?? 0,
      ...(latest === undefined ? {} : { latestChapter: toChapterRef(latest) }),
      ...(lastReadChapter === undefined ? {} : { lastReadChapter: toChapterRef(lastReadChapter) }),
      ...(readAt === '' ? {} : { lastReadAt: readAt }),
      ...(position === undefined
        ? {}
        : {
            lastReadPosition: {
              page: Math.min(position.lastPageIndex + 1, pageCount ?? Number.POSITIVE_INFINITY),
              ...(pageCount === undefined ? {} : { pageCount }),
              percent: position.readPercent,
            },
          }),
    });
  }

  return stats;
}

/**
 * Persists the live unread count. Only `unread_count` is written: the library's
 * `updated_at` is the resume-metadata event stamp and must not move on a recount.
 * A title with no local chapters keeps its stored count — a restored backup can
 * carry unread metadata before any provider chapter list is fetched.
 */
/**
 * Writes the recomputed unread counts. `afterWrite` runs inside the same transaction as
 * the count update, so a caller can re-queue the row with the value that was actually
 * stored. The recount itself must happen before the transaction (it spans chapters and
 * read states and SQLite transaction callbacks are synchronous), but the write and any
 * dependent bookkeeping commit together.
 */
export async function recomputeLibraryUnreadCounts(
  db: AppDrizzleDb,
  entries: readonly LibraryEntry[],
  afterWrite?: (tx: AppDrizzleDb) => void,
): Promise<Map<LibraryEntryId, number>> {
  const stats = getLibraryUnreadCounts(db, entries);
  const unread = new Map(
    entries.map((entry) => {
      const value = stats.get(entry.id);
      return [
        entry.id,
        value === undefined || value.chapterCount === 0 ? entry.unreadCount : value.unreadCount,
      ] as const;
    }),
  );
  const changed = entries.filter((entry) => entry.unreadCount !== unread.get(entry.id));

  if (changed.length > 0) {
    withTransaction(db, (tx) => {
      for (const entry of changed) {
        tx.update(libraryEntries)
          .set({ unreadCount: unread.get(entry.id) ?? entry.unreadCount })
          .where(eq(libraryEntries.id, entry.id))
          .run();
      }
      afterWrite?.(tx);
    });
  }

  return unread;
}

/** Convenience for one title's detail view; returns the refreshed count. */
export async function getLibraryEntryUnreadCount(
  db: AppDrizzleDb,
  entry: LibraryEntry,
): Promise<number> {
  const unread = await recomputeLibraryUnreadCounts(db, [entry]);
  return unread.get(entry.id) ?? entry.unreadCount;
}
