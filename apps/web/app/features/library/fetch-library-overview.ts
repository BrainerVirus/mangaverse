import { formatters } from '@/i18n/formatters';
import { activeLocale } from '@/i18n/runtime';
import type { LocalDataHandle } from '@/data/local-data-handle';
import { loadProviderSettings } from '@app/extensions';
import {
  contentSelectionLanguages,
  getDefaultAppSettings,
  releaseLanguageOrder,
  resolveContentSelection,
  type ChapterId,
  type LibraryEntry,
  type LibraryFilter,
  type LibraryShelfPredicate,
  type MangaIdentity,
  type ProviderContentSelection,
  type ProviderMappingId,
} from '@app/shared';
import type { LibraryItem } from './types.js';

/** The first shelf is one title with one action: the last one read. */
export const CONTINUE_READING_LIMIT = 1;
/** The most New chapters shows, on the widest page; the shelf hides the rest on a narrower one. */
export const RECENTLY_UPDATED_LIMIT = 6;
/** Read past the shelf, because a candidate can turn out to have nothing newer than was read. */
const FRESH_CANDIDATES = 12;

export interface LibraryChapterRef {
  readonly id: ChapterId;
  readonly providerMappingId: ProviderMappingId;
  readonly title: string;
  readonly index: number;
  /** When the provider released the chapter, when it says so. */
  readonly publishedAt?: string;
  /** First time the chapter was persisted; absent when the row predates timestamps. */
  readonly addedAt?: string;
}

export interface LibraryOverviewItem {
  readonly item: LibraryItem;
  readonly chapterCount: number;
  readonly unreadCount: number;
  readonly latestChapter?: LibraryChapterRef;
  readonly lastReadChapter?: LibraryChapterRef;
  readonly lastReadAt?: string;
  /** Where reading stopped in the last read chapter. */
  readonly lastReadPosition?: {
    readonly page: number;
    readonly pageCount?: number;
    readonly percent: number;
  };
}

/** The shelves above the saved titles. No title is ever in two of them. */
export interface LibraryOverviewData {
  readonly continueReading: readonly LibraryOverviewItem[];
  /** The newest unread title, given only while nothing is in progress. */
  readonly startReading?: readonly LibraryOverviewItem[];
  readonly recentlyUpdated: readonly LibraryOverviewItem[];
}

export interface FetchLibraryOverviewOptions {
  /** The library page filters; the sections show the same narrowed set. */
  readonly filter?: LibraryFilter;
  /** Optional active smart-shelf predicate ANDed with the filters. */
  readonly predicate?: LibraryShelfPredicate;
  readonly continueLimit?: number;
  readonly recentlyUpdatedLimit?: number;
}

function updatedAt(item: LibraryOverviewItem): string {
  return item.latestChapter?.publishedAt ?? item.latestChapter?.addedAt ?? '';
}

function newestFirst(a: LibraryOverviewItem, b: LibraryOverviewItem): number {
  const left = updatedAt(a);
  const right = updatedAt(b);
  if (left !== right) return left === '' ? 1 : right === '' ? -1 : right.localeCompare(left);
  const indexOrder = (b.latestChapter?.index ?? 0) - (a.latestChapter?.index ?? 0);
  if (indexOrder !== 0) return indexOrder;
  return formatters().collator.compare(a.item.manga.canonicalTitle, b.item.manga.canonicalTitle);
}

function lastReadFirst(a: LibraryOverviewItem, b: LibraryOverviewItem): number {
  const left = a.lastReadAt ?? a.item.entry.updatedAt ?? '';
  const right = b.lastReadAt ?? b.item.entry.updatedAt ?? '';
  if (left !== right) return left === '' ? 1 : right === '' ? -1 : right.localeCompare(left);
  return formatters().collator.compare(a.item.manga.canonicalTitle, b.item.manga.canonicalTitle);
}

/**
 * Chapters past the last read one. Chapter indexes only compare inside one provider mapping; a
 * provider switch can renumber them, so across mappings the title's unread state decides.
 */
export function hasNewChapter(item: LibraryOverviewItem): boolean {
  const latest = item.latestChapter;
  if (item.unreadCount === 0 || latest === undefined) return false;
  const lastRead = item.lastReadChapter;
  if (lastRead === undefined || lastRead.providerMappingId !== latest.providerMappingId) {
    return true;
  }
  return latest.index > lastRead.index;
}

/**
 * Continue reading and new chapters, read from local SQLite only: opening
 * the library never waits on a provider. Both sections apply the page filter,
 * so a category or status filter narrows the sections with the grid.
 *
 * Each shelf is selected and bounded in SQL (`listLibraryContinueReading`,
 * `listLibraryRecentlyUpdated`), so opening the library never loads every title's
 * chapters. Chapter stats are then read only for the handful of selected rows;
 * this is what keeps the overview off the 200,000-chapter path.
 *
 * "New chapters" means chapters past the last read one, not a provider sync
 * timestamp: chapter `updatedAt` moves on every re-check and would fake a change.
 *
 * The title in Continue reading is left out of New chapters; another one in progress is listed there
 * when it has newer chapters. With nothing in progress every candidate is unopened, so the first is
 * offered to start and none is news.
 */
export async function fetchLibraryOverview(
  db: LocalDataHandle,
  options: FetchLibraryOverviewOptions = {},
): Promise<LibraryOverviewData> {
  const [
    {
      getLibraryChapterStats,
      getMangaIdentities,
      listLibraryContinueReading,
      listLibraryRecentlyUpdated,
    },
    { getAppSettings },
  ] = await Promise.all([
    import('@/data/library-repository'),
    import('@/data/settings-repository'),
  ]);
  const continueLimit = options.continueLimit ?? CONTINUE_READING_LIMIT;
  const recentlyUpdatedLimit = options.recentlyUpdatedLimit ?? RECENTLY_UPDATED_LIMIT;
  const filter = options.filter;
  const query = {
    ...(filter === undefined ? {} : { filter }),
    ...(options.predicate === undefined ? {} : { predicate: options.predicate }),
  };

  const [continueEntries, updatedEntries, settings] = await Promise.all([
    listLibraryContinueReading(db, { ...query, limit: continueLimit }),
    listLibraryRecentlyUpdated(db, {
      ...query,
      limit: Math.max(recentlyUpdatedLimit, FRESH_CANDIDATES) + continueLimit,
    }),
    getAppSettings(db).catch(() => getDefaultAppSettings()),
  ]);
  const inProgress = new Set(continueEntries.map((entry) => entry.id));
  const freshEntries = updatedEntries.filter((entry) => !inProgress.has(entry.id));
  if (continueEntries.length === 0 && freshEntries.length === 0) {
    return { continueReading: [], recentlyUpdated: [] };
  }

  // One stats read for the union of both shelves, never the whole library.
  const byId = new Map<string, LibraryEntry>();
  for (const entry of [...continueEntries, ...freshEntries]) byId.set(entry.id, entry);
  const selected = [...byId.values()];
  const locale = activeLocale();
  const defaultLanguages = releaseLanguageOrder(
    contentSelectionLanguages(settings.contentLanguages),
    locale,
  );
  const identities = await getMangaIdentities(
    db,
    selected.map((entry) => entry.mangaId),
  );
  const identityById = new Map<string, MangaIdentity>(
    identities.map((identity) => [identity.id, identity]),
  );

  // Resolve each title's active source so per-source and per-title language choices
  // win over the global app setting (#884).
  const providerIdForEntry = new Map<string, string>();
  const uniqueProviderIds = new Set<string>();
  for (const entry of selected) {
    const manga = identityById.get(entry.mangaId);
    if (manga === undefined) continue;
    const mappingId =
      entry.activeProviderMappingId ??
      manga.preferredChapterSourceId ??
      manga.defaultProviderMappingId;
    const source = manga.providerMappings.find((mapping) => mapping.id === mappingId)?.providerId;
    if (source !== undefined) {
      const id = String(source);
      providerIdForEntry.set(entry.id, id);
      uniqueProviderIds.add(id);
    }
  }
  const providerOverrides = new Map<string, ProviderContentSelection | undefined>(
    await Promise.all(
      [...uniqueProviderIds].map(
        async (providerId) =>
          [
            providerId,
            await loadProviderSettings(db, providerId).then(
              (providerSettings) => providerSettings.contentSelection,
              () => undefined,
            ),
          ] as const,
      ),
    ),
  );
  const languagesByEntry: Record<string, readonly string[]> = {};
  for (const entry of selected) {
    const manga = identityById.get(entry.mangaId);
    const providerId = providerIdForEntry.get(entry.id);
    const chosen = resolveContentSelection({
      app: settings.contentLanguages,
      override: providerId === undefined ? undefined : providerOverrides.get(providerId),
      title: manga?.chapterSelection,
    }).languages;
    languagesByEntry[entry.id] = releaseLanguageOrder(chosen, locale);
  }

  const stats = await getLibraryChapterStats(db, selected, defaultLanguages, languagesByEntry);

  const itemFor = (entry: LibraryEntry): LibraryOverviewItem | undefined => {
    const manga = identityById.get(entry.mangaId);
    if (manga === undefined) return undefined;
    const entryStats = stats.get(entry.id);
    return {
      item: { entry, manga },
      chapterCount: entryStats?.chapterCount ?? 0,
      unreadCount:
        entryStats === undefined || entryStats.chapterCount === 0
          ? entry.unreadCount
          : entryStats.unreadCount,
      ...(entryStats?.latestChapter === undefined
        ? {}
        : { latestChapter: entryStats.latestChapter }),
      ...(entryStats?.lastReadChapter === undefined
        ? {}
        : { lastReadChapter: entryStats.lastReadChapter }),
      ...(entryStats?.lastReadAt === undefined ? {} : { lastReadAt: entryStats.lastReadAt }),
      ...(entryStats?.lastReadPosition === undefined
        ? {}
        : { lastReadPosition: entryStats.lastReadPosition }),
    };
  };
  const continueItems = continueEntries.flatMap((entry) => itemFor(entry) ?? []);
  const freshItems = freshEntries.flatMap((entry) => itemFor(entry) ?? []);

  const continueReading = continueItems
    .filter((item) => item.item.entry.lastReadChapterId !== undefined)
    .sort(lastReadFirst)
    .slice(0, continueLimit);

  const fresh = freshItems.filter(hasNewChapter).sort(newestFirst);

  return continueReading.length === 0
    ? { continueReading, startReading: fresh.slice(0, continueLimit), recentlyUpdated: [] }
    : { continueReading, recentlyUpdated: fresh.slice(0, recentlyUpdatedLimit) };
}
