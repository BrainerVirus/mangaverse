import { eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core';
import type { MangaId, ProviderMappingId } from '@app/shared';
import type { AppDrizzleDb } from './adapter.js';
import { readIdChunks } from './read-id-chunks.js';
import {
  chapterReadState,
  chapters,
  downloads,
  libraryEntries,
  mangaIdentities,
  syncState,
} from './schema.js';
import {
  CHAPTER_LANGUAGE_SQL_FUNCTION,
  CHAPTER_NUMBERED_SQL_FUNCTION,
} from './sqlite-functions.js';
import { withTransaction } from './transactions.js';

/**
 * Chapter counts for library rows, in the unit the title page lists: one per chapter number,
 * whatever languages and releases it comes in. Internal queries, not host procedures.
 */
interface LibraryChapterCounts {
  /** Chapters on the entry's reading mapping, or every mapping when it has none. */
  readonly chapterCount: number;
  readonly unreadCount: number;
}

/** One source's counts for one title, in the languages the title is read in. */
interface ChapterRowGroup {
  readonly mangaId: string;
  readonly providerMappingId: string;
  readonly chapterCount: number;
  readonly unreadCount: number;
  readonly offlineCount: number;
  /** Chapters with a failed download and nothing saved. */
  readonly failedCount: number;
}

const named = (name: string) => sql.raw(name);
const isNumbered = named(CHAPTER_NUMBERED_SQL_FUNCTION);
const isChosen = named(CHAPTER_LANGUAGE_SQL_FUNCTION);

type SqlOperand = SQL | AnySQLiteColumn;

/** Whether a chapter's language is one the joined title is read in. */
export function isInTitleLanguages(language: SqlOperand): SQL {
  return sql`CASE WHEN ${mangaIdentities.chapterSelectionJson} IS NULL THEN 1
    ELSE ${isChosen}(${mangaIdentities.chapterSelectionJson}, ${language}) END`;
}

/** Whether one language has this number in several volumes, so the volume tells chapters apart. */
function restartsPerVolume(mangaId: SqlOperand, mappingId: SqlOperand, index: SqlOperand): SQL {
  return sql`EXISTS (
    SELECT 1 FROM chapters a JOIN chapters b
      ON b.manga_id = a.manga_id AND b.chapter_index = a.chapter_index
      AND b.provider_mapping_id = a.provider_mapping_id
      AND b.language = a.language
      AND nullif(b.volume, '') <> nullif(a.volume, '')
    WHERE a.manga_id = ${mangaId}
      AND a.chapter_index = ${index}
      AND a.provider_mapping_id = ${mappingId}
  )`;
}

/**
 * `chapterRowKeyer` from `@app/shared` in SQL, so a page never reads a title's chapters into the
 * process; change both together. A chapter counts when one of its releases is in a chosen
 * language, and is read once any release is, chosen or not. The title is only parsed where several
 * releases share a number, which is the only place it can matter.
 */
function chapterRowGroups(db: AppDrizzleDb, mangaIds: readonly string[]): ChapterRowGroup[] {
  const volume = sql`nullif(${chapters.volume}, '')`;
  const sameNumber = sql`(PARTITION BY ${chapters.mangaId}, ${chapters.chapterIndex},
    ${chapters.providerMappingId})`;
  return readIdChunks(mangaIds, (chunk) =>
    db.all<ChapterRowGroup>(sql`
      SELECT manga_id AS "mangaId", provider_mapping_id AS "providerMappingId",
        sum(chosen) AS "chapterCount",
        sum(chosen AND NOT is_read) AS "unreadCount",
        sum(saved) AS "offlineCount",
        sum(failed AND NOT saved) AS "failedCount"
      FROM (
        SELECT manga_id, provider_mapping_id, max(chosen) AS chosen, max(is_read) AS is_read,
          max(chosen AND saved) AS saved, max(chosen AND failed) AS failed
        FROM (
          SELECT ${chapters.mangaId} AS manga_id,
            ${chapters.providerMappingId} AS provider_mapping_id,
            ${chapters.chapterIndex} AS chapter_index,
            CASE
              WHEN count(*) OVER ${sameNumber} = 1 THEN ''
              WHEN NOT ${isNumbered}(${chapters.title}, ${chapters.chapterIndex})
                THEN 'id:' || ${chapters.id}
              WHEN min(${volume}) OVER ${sameNumber} <> max(${volume}) OVER ${sameNumber}
                AND ${restartsPerVolume(chapters.mangaId, chapters.providerMappingId, chapters.chapterIndex)}
                THEN 'volume:' || coalesce(${volume}, '')
              ELSE ''
            END AS row_key,
            ${isInTitleLanguages(chapters.language)} AS chosen,
            coalesce(${chapterReadState.completed}, 0) AS is_read,
            coalesce(${downloads.status} IN ('complete', 'partial'), 0) AS saved,
            coalesce(${downloads.status} NOT IN
              ('queued', 'downloading', 'complete', 'partial', 'cancelled'), 0) AS failed
          FROM ${chapters}
          LEFT JOIN ${mangaIdentities} ON ${mangaIdentities.id} = ${chapters.mangaId}
          LEFT JOIN ${chapterReadState} ON ${chapterReadState.chapterId} = ${chapters.id}
          LEFT JOIN ${downloads} ON ${downloads.chapterId} = ${chapters.id}
            AND ${downloads.mangaId} = ${chapters.mangaId}
          WHERE ${inArray(chapters.mangaId, chunk)}
        )
        GROUP BY manga_id, chapter_index, provider_mapping_id, row_key
      )
      GROUP BY manga_id, provider_mapping_id
    `),
  );
}

/** Adds up a title's groups on the source it is read from, or on every one when that has none. */
function countsOnSource(
  groups: readonly ChapterRowGroup[],
  sourceMappingId: string | null | undefined,
): Omit<ChapterRowGroup, 'mangaId' | 'providerMappingId'> {
  const scoped = groups.filter(
    (group) => group.providerMappingId === sourceMappingId && group.chapterCount > 0,
  );
  const total = { chapterCount: 0, unreadCount: 0, offlineCount: 0, failedCount: 0 };
  for (const group of scoped.length > 0 ? scoped : groups) {
    total.chapterCount += group.chapterCount;
    total.unreadCount += group.unreadCount;
    total.offlineCount += group.offlineCount;
    total.failedCount += group.failedCount;
  }
  return total;
}

function groupsByManga(
  db: AppDrizzleDb,
  mangaIds: readonly string[],
): Map<string, ChapterRowGroup[]> {
  const byManga = new Map<string, ChapterRowGroup[]>();
  for (const group of chapterRowGroups(db, mangaIds)) {
    const list = byManga.get(group.mangaId);
    if (list === undefined) byManga.set(group.mangaId, [group]);
    else list.push(group);
  }
  return byManga;
}

/**
 * One title's unread chapters in the languages it is read in, on one mapping or on every one.
 * Synchronous, so a recount can run inside the transaction that moved the chapters.
 */
export function countUnreadChapters(
  db: AppDrizzleDb,
  mangaId: MangaId,
  providerMappingId?: ProviderMappingId,
): number {
  return chapterRowGroups(db, [mangaId])
    .filter(
      (group) => providerMappingId === undefined || group.providerMappingId === providerMappingId,
    )
    .reduce((sum, group) => sum + group.unreadCount, 0);
}

/**
 * Counts for a set of library rows: the active (then default) mapping wins, and a title with no
 * chapters on it falls back to every mapping. A title's own chapter languages narrow both.
 */
export function getLibraryUnreadCounts<Id extends string>(
  db: AppDrizzleDb,
  entries: readonly {
    readonly id: Id;
    readonly mangaId: string;
    readonly activeProviderMappingId?: string | null;
  }[],
): Map<Id, LibraryChapterCounts> {
  if (entries.length === 0) return new Map();
  const mangaIds = entries.map((entry) => entry.mangaId);
  const byManga = groupsByManga(db, mangaIds);
  const defaultMapping = new Map(
    readIdChunks(mangaIds, (chunk) =>
      db
        .select({
          id: mangaIdentities.id,
          mappingId: mangaIdentities.defaultProviderMappingId,
        })
        .from(mangaIdentities)
        .where(inArray(mangaIdentities.id, chunk))
        .all(),
    ).map((row) => [row.id, row.mappingId]),
  );
  return new Map(
    entries.map((entry) => {
      const { chapterCount, unreadCount } = countsOnSource(
        byManga.get(entry.mangaId) ?? [],
        entry.activeProviderMappingId ?? defaultMapping.get(entry.mangaId),
      );
      return [entry.id, { chapterCount, unreadCount }] as const;
    }),
  );
}

/** Offline counts per title, on the source its page shows. Titles with no chapters are omitted. */
export function countOfflineChapters(
  db: AppDrizzleDb,
  mangaIds: readonly string[],
): {
  readonly mangaId: string;
  readonly totalChapters: number;
  readonly offlineChapters: number;
  readonly failedChapters: number;
}[] {
  const byManga = groupsByManga(db, mangaIds);
  const sources = new Map(
    readIdChunks([...byManga.keys()], (chunk) =>
      db
        .select({
          id: mangaIdentities.id,
          mappingId: sql<string | null>`coalesce(
            nullif(${libraryEntries.activeProviderMappingId}, ''),
            nullif(${mangaIdentities.preferredChapterSourceId}, ''),
            ${mangaIdentities.defaultProviderMappingId}
          )`,
        })
        .from(mangaIdentities)
        .leftJoin(libraryEntries, eq(libraryEntries.mangaId, mangaIdentities.id))
        .where(inArray(mangaIdentities.id, chunk))
        .all(),
    ).map((row) => [row.id, row.mappingId]),
  );
  return [...byManga].map(([mangaId, groups]) => {
    const counts = countsOnSource(groups, sources.get(mangaId));
    return {
      mangaId,
      totalChapters: counts.chapterCount,
      offlineChapters: counts.offlineCount,
      failedChapters: counts.failedCount,
    };
  });
}

/**
 * Whether the chapter aliased `c` is unread by the rule `chapterRowGroups` counts with: no release
 * with its row key was read. For a query that must stop at the first unread chapter.
 */
export function unreadInEveryRelease(): SQL {
  return sql`NOT EXISTS (
    SELECT 1 FROM chapters other
    JOIN chapter_read_state other_read
      ON other_read.chapter_id = other.id AND other_read.completed = 1
    WHERE other.manga_id = c.manga_id
      AND other.chapter_index = c.chapter_index
      AND other.provider_mapping_id = c.provider_mapping_id
      AND (other.id = c.id OR (
        ${isNumbered}(other.title, other.chapter_index)
        AND ${isNumbered}(c.title, c.chapter_index)
        AND (coalesce(other.volume, '') = coalesce(c.volume, '') OR NOT ${restartsPerVolume(
          sql`c.manga_id`,
          sql`c.provider_mapping_id`,
          sql`c.chapter_index`,
        )})
      ))
  )`;
}

const RECOUNTED_KEY = 'unread-per-chapter';

/**
 * The unread sort and smart shelves read the stored count, and one stored before chapters were
 * counted once per number stays too high until something recounts its title. Runs at open, once
 * per database; the counts are derived, so nothing is queued for sync.
 */
export function recountStoredUnreadOnce(db: AppDrizzleDb): void {
  // An older or partial snapshot can lack the tables; there is nothing to recount then.
  const tables = db.all(
    sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('sync_state', 'chapters')`,
  );
  if (tables.length < 2) return;
  const isCounted = db.select().from(syncState).where(eq(syncState.key, RECOUNTED_KEY)).get();
  if (isCounted !== undefined) return;
  const entries = db.select().from(libraryEntries).all();
  if (entries.length === 0) return;
  const counts = getLibraryUnreadCounts(db, entries);
  withTransaction(db, (tx) => {
    for (const entry of entries) {
      const count = counts.get(entry.id);
      // A restored title keeps its count until its chapters are here.
      if (count === undefined || count.chapterCount === 0) continue;
      if (count.unreadCount === entry.unreadCount) continue;
      tx.update(libraryEntries)
        .set({ unreadCount: count.unreadCount })
        .where(eq(libraryEntries.id, entry.id))
        .run();
    }
    tx.insert(syncState)
      .values({ key: RECOUNTED_KEY, valueJson: true, updatedAt: new Date().toISOString() })
      .run();
  });
}
