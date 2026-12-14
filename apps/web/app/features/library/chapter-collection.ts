import type { LocalDataHandle } from '@/data/local-data-handle';
import type { ChapterRow } from '@/data/manga-detail-repository';
import {
  CHAPTER_WINDOW_MAX,
  getChapterRows,
  listChapterWindow,
} from '@/data/manga-detail-repository';
import { toChapterId, toMangaId, type Chapter, type ProviderMappingId } from '@app/shared';
import { createWindowedCollection, type ChangeFeed } from '../../lib/host-collections.js';

/** Rows per compound-cursor page; a 500-row window walks at most three pages. */
const CHAPTER_WINDOW_PAGE_SIZE = 200;

/** A window row as the chapter list renders it; pages stay loaded on demand. */
export function chapterRowToChapter(row: ChapterRow): Chapter {
  return {
    id: row.id,
    mangaId: row.mangaId,
    providerMappingId: row.providerMappingId,
    language: row.language,
    title: row.title,
    index: row.index,
    ...(row.volume !== undefined ? { volume: row.volume } : {}),
    ...(row.publishedAt !== undefined ? { publishedAt: row.publishedAt } : {}),
    ...(row.releaseId !== undefined ? { releaseId: row.releaseId } : {}),
    pages: [],
  };
}

export interface ChapterWindowOptions {
  /**
   * The effective content-language filter (S8): `undefined` loads every language,
   * an empty list is an explicit no-match. Callers pass the result of the one
   * selection resolution, not a raw preference list.
   */
  readonly languages?: readonly string[] | undefined;
  /** Only this mapping's chapters; the active provider mapping of the detail view. */
  readonly mappingId?: ProviderMappingId | undefined;
}

/**
 * A title's chapters, loaded on demand: a live query filtered to one title and
 * active mapping loads one bounded window, ordered by the compound `(index, id)`
 * cursor so ties across page edges are never skipped or repeated.
 */
export function createChapterWindowCollection(
  db: LocalDataHandle,
  subscribe: ChangeFeed,
  id: string,
  options: ChapterWindowOptions = {},
) {
  return createWindowedCollection<ChapterRow>({
    id,
    orderField: 'index',
    parentField: 'mangaId',
    keyField: 'id',
    pageSize: CHAPTER_WINDOW_PAGE_SIZE,
    maxWindow: CHAPTER_WINDOW_MAX,
    keyOf: (row) => row.id,
    loadWindow: ({ parent, limit, after, afterKey, exact }) =>
      listChapterWindow(db, {
        mangaId: toMangaId(parent),
        limit,
        ...(after === undefined ? {} : { afterIndex: after }),
        ...(after !== undefined && afterKey !== undefined
          ? { afterId: toChapterId(afterKey) }
          : {}),
        ...(exact === undefined ? {} : { exactIndex: exact }),
        ...(options.languages === undefined ? {} : { languages: options.languages }),
        ...(options.mappingId === undefined ? {} : { providerMappingId: options.mappingId }),
      }),
    loadKeys: (keys) => getChapterRows(db, keys.map(toChapterId)),
    table: 'chapters',
    subscribe,
  });
}
