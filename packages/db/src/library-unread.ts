import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  chapterLanguageAllowed,
  contentSelectionLanguages,
  normalizeChapterLanguage,
  parseContentSelection,
  type LibraryEntry,
  type LibraryEntryId,
  type MangaId,
  type ProviderMappingId,
} from '@app/shared';
import type { AppDrizzleDb } from './adapter.js';
import { readIdChunks } from './read-id-chunks.js';
import { chapterReadState, chapters, mangaIdentities } from './schema.js';

/**
 * Unread counts for one page of library rows. An internal query, not a host procedure:
 * the page asks the host for its rows and this runs beside it.
 */
export interface LibraryChapterCounts {
  /** Chapters on the entry's reading mapping, or every mapping when it has none. */
  readonly chapterCount: number;
  readonly unreadCount: number;
}

/** Whether a stored chapter language is one the title is read in; no choice means every one. */
export function titleLanguageFilter(stored: unknown): (language: string | null) => boolean {
  const selection = parseContentSelection(stored);
  const languages = selection === undefined ? undefined : contentSelectionLanguages(selection);
  return (language) => chapterLanguageAllowed(languages, normalizeChapterLanguage(language));
}

const unreadChapters = sql<number>`sum(
  case when ${chapterReadState.completed} is null
    or ${chapterReadState.completed} = 0 then 1 else 0 end
)`;

/**
 * One title's unread chapters in the languages it is read in, on one mapping or on every one.
 * Synchronous, so a recount can run inside the transaction that moved the chapters.
 */
export function countUnreadChapters(
  db: AppDrizzleDb,
  mangaId: MangaId,
  providerMappingId?: ProviderMappingId,
): number {
  const identity = db
    .select({ chapterSelectionJson: mangaIdentities.chapterSelectionJson })
    .from(mangaIdentities)
    .where(eq(mangaIdentities.id, mangaId))
    .get();
  const isChosen = titleLanguageFilter(identity?.chapterSelectionJson);
  return db
    .select({ language: chapters.language, unreadCount: unreadChapters })
    .from(chapters)
    .leftJoin(chapterReadState, eq(chapterReadState.chapterId, chapters.id))
    .where(
      providerMappingId === undefined
        ? eq(chapters.mangaId, mangaId)
        : and(eq(chapters.mangaId, mangaId), eq(chapters.providerMappingId, providerMappingId)),
    )
    .groupBy(chapters.language)
    .all()
    .filter((group) => isChosen(group.language))
    .reduce((sum, group) => sum + group.unreadCount, 0);
}

/**
 * Unread counts for one page of library rows, grouped per title, mapping and language in SQL so a
 * page never reads a title's chapters into the process. Same rules as
 * `getLibraryChapterStats`: the active (then default) mapping wins, and a title with no
 * chapters on it falls back to every mapping. A title's own chapter languages narrow both.
 */
export async function getLibraryUnreadCounts(
  db: AppDrizzleDb,
  entries: readonly LibraryEntry[],
): Promise<Map<LibraryEntryId, LibraryChapterCounts>> {
  const counts = new Map<LibraryEntryId, LibraryChapterCounts>();
  if (entries.length === 0) return counts;

  const mangaIds = entries.map((entry) => entry.mangaId);
  const groups = readIdChunks(mangaIds, (chunk) =>
    db
      .select({
        mangaId: chapters.mangaId,
        providerMappingId: chapters.providerMappingId,
        language: chapters.language,
        chapterCount: sql<number>`count(*)`,
        unreadCount: unreadChapters,
      })
      .from(chapters)
      .leftJoin(chapterReadState, eq(chapterReadState.chapterId, chapters.id))
      .where(inArray(chapters.mangaId, chunk))
      .groupBy(chapters.mangaId, chapters.providerMappingId, chapters.language)
      .all(),
  );

  const identityByMangaId = new Map(
    readIdChunks(mangaIds, (chunk) =>
      db
        .select({
          id: mangaIdentities.id,
          defaultProviderMappingId: mangaIdentities.defaultProviderMappingId,
          chapterSelectionJson: mangaIdentities.chapterSelectionJson,
        })
        .from(mangaIdentities)
        .where(inArray(mangaIdentities.id, chunk))
        .all(),
    ).map((row) => [row.id, row]),
  );

  const groupsByMangaId = new Map<string, (typeof groups)[number][]>();
  for (const group of groups) {
    const list = groupsByMangaId.get(group.mangaId);
    if (list === undefined) groupsByMangaId.set(group.mangaId, [group]);
    else list.push(group);
  }

  for (const entry of entries) {
    const identity = identityByMangaId.get(entry.mangaId);
    const isChosen = titleLanguageFilter(identity?.chapterSelectionJson);
    const all = (groupsByMangaId.get(entry.mangaId) ?? []).filter((group) =>
      isChosen(group.language),
    );
    const sourceMappingId = entry.activeProviderMappingId ?? identity?.defaultProviderMappingId;
    const scoped = all.filter((group) => group.providerMappingId === sourceMappingId);
    const rows = scoped.length > 0 ? scoped : all;
    counts.set(entry.id, {
      chapterCount: rows.reduce((sum, row) => sum + row.chapterCount, 0),
      unreadCount: rows.reduce((sum, row) => sum + row.unreadCount, 0),
    });
  }
  return counts;
}
