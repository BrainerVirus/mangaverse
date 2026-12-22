import type { AppDrizzleDb } from '@app/db/browser';
import {
  getChapterProviderMappingId,
  getMangaIdentity,
  upsertChaptersBatch,
  upsertChapterWithPages,
  upsertMangaIdentity,
} from '@app/db/browser';
import type { MangaDetailData } from '@/features/library';
import type { Chapter, ChapterPage, MangaIdentity } from '@app/shared';
import { toChapterPageId } from '@app/shared';

const CHAPTER_BATCH_CHUNK_SIZE = 10_000;

/**
 * Ensures a card/provider identity and its mappings exist locally without overwriting a
 * stored title. Reuses the same upsertMangaIdentity path as provider detail persistence,
 * so adding an unopened search result to the library has a real local identity first.
 */
export async function persistMangaLocally(db: AppDrizzleDb, manga: MangaIdentity): Promise<void> {
  const existing = await getMangaIdentity(db, manga.id);
  if (existing !== undefined) return;
  await upsertMangaIdentity(db, manga);
}

/** Writes a provider-resolved manga detail (identity + chapter list) locally. */
export async function persistMangaDetailToDb(
  db: AppDrizzleDb,
  detail: MangaDetailData,
): Promise<void> {
  await upsertMangaIdentity(db, detail.manga);

  const mappingId = detail.manga.defaultProviderMappingId;
  const providerId = detail.manga.providerMappings.find(
    (mapping) => mapping.id === mappingId,
  )?.providerId;

  const batch = detail.chapters.map((chapter) => ({
    chapterId: chapter.id,
    mangaId: chapter.mangaId,
    providerMappingId: mappingId,
    ...(providerId !== undefined ? { providerId: String(providerId) } : {}),
    ...(chapter.providerChapterId !== undefined
      ? { providerChapterId: chapter.providerChapterId }
      : {}),
    ...(chapter.releaseId !== undefined ? { releaseId: chapter.releaseId } : {}),
    ...(chapter.language !== undefined ? { language: chapter.language } : {}),
    title: chapter.title,
    index: chapter.index,
    ...(chapter.volume !== undefined ? { volume: chapter.volume } : {}),
    ...(chapter.publishedAt !== undefined ? { publishedAt: chapter.publishedAt } : {}),
    ...(chapter.pages.length > 0 ? { pages: [...chapter.pages] } : {}),
  }));

  for (let start = 0; start < batch.length; start += CHAPTER_BATCH_CHUNK_SIZE) {
    // oxlint-disable-next-line eslint/no-await-in-loop
    // react-doctor-disable-next-line react-doctor/async-await-in-loop -- chunked to stay within the data-host procedure cap (10,000 rows per batch)
    const result = await upsertChaptersBatch(
      db,
      batch.slice(start, start + CHAPTER_BATCH_CHUNK_SIZE),
    );
    if (!result.ok) {
      throw new Error(result.error.message);
    }
  }
}

/** Writes provider page URLs onto an existing chapter record. */
export async function persistChapterPagesToDb(
  db: AppDrizzleDb,
  chapter: Chapter,
  pages: readonly ChapterPage[],
): Promise<void> {
  const manga = await getMangaIdentity(db, chapter.mangaId);
  if (manga === undefined) {
    return;
  }
  // A chapter read through a switched mapping must keep that mapping; writing
  // it under the default one would collide with its primary key instead.
  const mappingId =
    (await getChapterProviderMappingId(db, chapter.id)) ??
    chapter.providerMappingId ??
    manga.defaultProviderMappingId;

  const result = await upsertChapterWithPages(db, {
    chapterId: chapter.id,
    mangaId: chapter.mangaId,
    providerMappingId: mappingId,
    ...(chapter.providerId !== undefined ? { providerId: String(chapter.providerId) } : {}),
    ...(chapter.providerChapterId !== undefined
      ? { providerChapterId: chapter.providerChapterId }
      : {}),
    ...(chapter.releaseId !== undefined ? { releaseId: chapter.releaseId } : {}),
    ...(chapter.language !== undefined ? { language: chapter.language } : {}),
    title: chapter.title,
    index: chapter.index,
    ...(chapter.volume !== undefined ? { volume: chapter.volume } : {}),
    ...(chapter.publishedAt !== undefined ? { publishedAt: chapter.publishedAt } : {}),
    pages: pages.map((page) => ({
      ...page,
      id: page.id ?? toChapterPageId(crypto.randomUUID()),
    })),
  });

  if (!result.ok) {
    throw new Error(result.error.message);
  }
}

/**
 * How long a persisted provider detail is treated as fresh. Opening a cached title
 * renders immediately either way; only the background refresh waits for this window,
 * so a page open cannot become a provider call on every mount (O3: reuse until stale).
 */
export const MANGA_DETAIL_STALE_MS = 15 * 60_000;

export function shouldRefreshMangaDetail(
  local: MangaDetailData | null,
  nowMs: number = Date.now(),
): boolean {
  if (local === null) {
    return true;
  }
  if (local.chapters.length === 0) {
    return true;
  }
  const updatedAt = local.manga.updatedAt;
  if (updatedAt === undefined) {
    return true;
  }
  const updatedMs = Date.parse(updatedAt);
  return Number.isNaN(updatedMs) || nowMs - updatedMs >= MANGA_DETAIL_STALE_MS;
}
