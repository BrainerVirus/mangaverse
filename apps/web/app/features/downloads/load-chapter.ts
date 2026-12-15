import { getChapter } from '@/data/reader-repository';
import type { LocalDataHandle } from '@/data/local-data-handle';
import type { ChapterId } from '@app/shared';

import { currentProviderRefusal, getBindingForChapterId } from '../../lib/provider-registry.js';
import type { DownloadChapterSource } from './download-engine.js';

/**
 * Queueing reads only SQLite. The provider call that supplies page URLs happens when
 * the download actually starts, so tapping Download does not block on the network.
 */
export async function readDownloadChapter(
  db: LocalDataHandle,
  chapterId: ChapterId,
): Promise<DownloadChapterSource | undefined> {
  const chapter = await getChapter(db, chapterId);
  if (chapter === undefined) return undefined;
  const providerId = chapter.providerId ?? getBindingForChapterId(chapterId)?.providerId;
  return providerId === undefined ? undefined : { chapter, providerId: String(providerId) };
}

/**
 * Loads the page list through `getPages` (which runs behind the provider transport and
 * its request gate) and returns the chapter with its pages persisted. Selection is
 * deliberately not consulted: an explicit download keeps finishing outside a new
 * content-language filter, matching the engine's explicit policy.
 */
export async function loadDownloadChapter(
  db: LocalDataHandle,
  chapterId: ChapterId,
  signal?: AbortSignal,
): Promise<DownloadChapterSource | undefined> {
  // The provider page graph loads when a download actually starts, not with the
  // shell's downloads provider.
  // Job-start check (S15): a held or revoked provider starts no new download,
  // even when the page list is already stored; reading stored pages is unaffected.
  const [{ ensureProviderChapterPages }, queued] = await Promise.all([
    import('../../queries/provider-query-options.js'),
    readDownloadChapter(db, chapterId),
  ]);
  if (queued !== undefined) {
    const refusal = await currentProviderRefusal(db, queued.providerId);
    if (refusal !== null) throw refusal;
  }
  await ensureProviderChapterPages(db, chapterId, signal);
  return readDownloadChapter(db, chapterId);
}
