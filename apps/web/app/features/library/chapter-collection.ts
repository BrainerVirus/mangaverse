import type { LocalDataHandle } from '@/data/local-data-handle';
import type { ChapterRow } from '@/data/manga-detail-repository';
import {
  CHAPTER_WINDOW_MAX,
  getChapterRows,
  listChapterWindow,
} from '@/data/manga-detail-repository';
import { toChapterId, toMangaId } from '@app/shared';
import { createWindowedCollection, type ChangeFeed } from '../../lib/host-collections.js';

export interface ChapterWindowOptions {
  /**
   * The effective content-language filter (S8): `undefined` loads every language,
   * an empty list is an explicit no-match. Callers pass the result of the one
   * selection resolution, not a raw preference list.
   */
  readonly languages?: readonly string[] | undefined;
}

/**
 * A title's chapters, loaded on demand: a live query filtered to one title with a limit loads
 * that window and no more (#210, on-demand sync). No surface reads it yet; the chapter list
 * moves to it with the per-surface migration, which also supplies the effective selection.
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
    maxWindow: CHAPTER_WINDOW_MAX,
    keyOf: (row) => row.id,
    loadWindow: ({ parent, limit, after, exact }) =>
      listChapterWindow(db, {
        mangaId: toMangaId(parent),
        limit,
        ...(after === undefined ? {} : { afterIndex: after }),
        ...(exact === undefined ? {} : { exactIndex: exact }),
        ...(options.languages === undefined ? {} : { languages: options.languages }),
      }),
    loadKeys: (keys) => getChapterRows(db, keys.map(toChapterId)),
    table: 'chapters',
    subscribe,
  });
}
