import type { Collection } from '@tanstack/db';
import { eq } from '@tanstack/db';
import { useLiveQuery, type InitialQueryBuilder } from '@tanstack/react-db';
import type { LocalDataHandle } from '@/data/local-data-handle';
import type { ChapterRow } from '@/data/manga-detail-repository';
import { CHAPTER_WINDOW_MAX } from '@/data/manga-detail-repository';
import type { MangaId, ProviderMappingId } from '@app/shared';
import { subscribeToLocalChanges } from '../../../lib/local-db.js';
import { createChapterWindowCollection } from '../chapter-collection.js';

interface ChapterCollections {
  readonly scope: number;
  readonly collections: Map<string, Collection<ChapterRow, string>>;
}

let collectionScopes = 0;
const chapterCache = new WeakMap<LocalDataHandle, ChapterCollections>();

function chapterCollectionFor(
  db: LocalDataHandle,
  mangaId: MangaId,
  mappingId: ProviderMappingId | undefined,
  languages: readonly string[] | undefined,
): Collection<ChapterRow, string> {
  let entry = chapterCache.get(db);
  if (entry === undefined) {
    collectionScopes += 1;
    entry = { scope: collectionScopes, collections: new Map() };
    chapterCache.set(db, entry);
  }
  const key = JSON.stringify([
    String(mangaId),
    mappingId === undefined ? '' : String(mappingId),
    languages === undefined ? '*' : languages.join(','),
  ]);
  const existing = entry.collections.get(key);
  if (existing !== undefined) return existing;
  const collection = createChapterWindowCollection(
    db,
    subscribeToLocalChanges,
    `chapters-window:${entry.scope}:${key}`,
    {
      ...(mappingId === undefined ? {} : { mappingId }),
      ...(languages === undefined ? {} : { languages }),
    },
  );
  entry.collections.set(key, collection);
  return collection;
}

function chapterQuery(collection: Collection<ChapterRow, string> | undefined, mangaId: MangaId) {
  return (q: InitialQueryBuilder) =>
    collection === undefined
      ? undefined
      : q
          .from({ chapter: collection })
          .where(({ chapter }) => eq(chapter.mangaId, mangaId))
          .orderBy(({ chapter }) => chapter.index, 'asc')
          .orderBy(({ chapter }) => chapter.id, 'asc')
          .limit(CHAPTER_WINDOW_MAX);
}

export interface ChapterWindowState {
  readonly rows: readonly ChapterRow[];
  readonly isLoading: boolean;
  readonly isError: boolean;
}

/**
 * The live chapter list for one title, active mapping and effective language
 * filter. The window collection owns the bounded SQL read and its compound
 * cursor; this hook only subscribes a live query to it.
 */
export function useChapterWindow(input: {
  readonly db: LocalDataHandle | null;
  readonly mangaId: MangaId;
  readonly mappingId: ProviderMappingId | undefined;
  readonly languages: readonly string[] | undefined;
  readonly enabled?: boolean;
}): ChapterWindowState {
  const enabled = input.enabled ?? true;
  const collection =
    !enabled || input.db === null
      ? undefined
      : chapterCollectionFor(input.db, input.mangaId, input.mappingId, input.languages);
  const query = useLiveQuery({ query: chapterQuery(collection, input.mangaId) });
  const rows = query.data ?? [];
  const isError = query.isLoadingError === true;
  return {
    rows,
    isLoading: enabled && collection !== undefined && !isError && query.status !== 'ready',
    isError,
  };
}
