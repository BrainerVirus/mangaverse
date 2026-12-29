import type {
  ProviderChapter,
  ProviderDetails,
  ProviderPage,
  ProviderSearchResultItem,
} from '@app/extensions-sdk';
import type { Chapter, ChapterPage, MangaIdentity } from '@app/shared';
import {
  normalizeChapterLanguage,
  toProviderId,
  toProviderMangaId,
  toProviderMappingId,
} from '@app/shared';

import { seriesFactsOf } from '../series-facts.js';
import { toMangadexAppChapterId, toMangadexAppMangaId, toMangadexChapterPageId } from './ids.js';

const MANGADEX_PROVIDER_ID = toProviderId('mangadex');

function buildMapping(mangadexMangaId: string, providerTitle: string) {
  return {
    id: toProviderMappingId(`dev-md-map-${mangadexMangaId}`),
    providerId: MANGADEX_PROVIDER_ID,
    providerMangaId: toProviderMangaId(mangadexMangaId),
    providerTitle,
    providerUrl: `https://mangadex.org/title/${mangadexMangaId}`,
  } as const;
}

/** Maps a provider search item to the app's canonical manga identity shape. */
export function providerItemToMangaIdentity(item: ProviderSearchResultItem): MangaIdentity {
  const mangadexMangaId = String(item.providerMangaId);
  const mapping = buildMapping(mangadexMangaId, item.title);
  return {
    id: toMangadexAppMangaId(mangadexMangaId),
    canonicalTitle: item.title,
    alternativeTitles: [],
    authors: [],
    artists: [],
    ...seriesFactsOf(item),
    contentRating: 'unknown',
    ...(item.description !== undefined ? { description: item.description } : {}),
    ...(item.coverUrl !== undefined ? { coverImageUrl: item.coverUrl } : {}),
    ...(item.communityScore !== undefined ? { communityScore: item.communityScore } : {}),
    ...(item.chapterCount !== undefined ? { chapterCount: item.chapterCount } : {}),
    providerMappings: [mapping],
    defaultProviderMappingId: mapping.id,
    merged: false,
  };
}

export function providerDetailsToMangaIdentity(
  mangadexMangaId: string,
  details: ProviderDetails,
): MangaIdentity {
  const canonicalTitle = details.titles[0]?.value ?? 'Untitled';
  const mapping = {
    ...buildMapping(mangadexMangaId, canonicalTitle),
    ...(details.availableLanguages !== undefined
      ? { availableLanguages: details.availableLanguages }
      : {}),
  };
  return {
    id: toMangadexAppMangaId(mangadexMangaId),
    canonicalTitle,
    alternativeTitles: details.titles.slice(1).map((title) => ({
      value: title.value,
      ...(title.locale !== undefined ? { locale: title.locale } : {}),
    })),
    authors: (details.authors ?? []).map((name) => ({ name })),
    artists: (details.artists ?? []).map((name) => ({ name })),
    ...seriesFactsOf(details),
    ...(details.finalChapter !== undefined ? { finalChapter: details.finalChapter } : {}),
    contentRating: details.contentRating ?? 'unknown',
    ...(details.description !== undefined ? { description: details.description } : {}),
    ...(details.coverUrl !== undefined ? { coverImageUrl: details.coverUrl } : {}),
    providerMappings: [mapping],
    defaultProviderMappingId: mapping.id,
    merged: false,
  };
}

export function providerChapterToChapter(
  mangadexMangaId: string,
  chapter: ProviderChapter,
): Chapter {
  return {
    id: toMangadexAppChapterId(chapter.id),
    mangaId: toMangadexAppMangaId(mangadexMangaId),
    providerId: MANGADEX_PROVIDER_ID,
    providerChapterId: chapter.id,
    releaseId: chapter.releaseId ?? chapter.id,
    language: normalizeChapterLanguage(chapter.language),
    title: chapter.title,
    index: chapter.index,
    ...(chapter.volume !== undefined ? { volume: chapter.volume } : {}),
    ...(chapter.publishedAt !== undefined ? { publishedAt: chapter.publishedAt } : {}),
    pages: [],
  };
}

/**
 * The app's manga-detail shape for a resolved MangaDex title. Structurally the
 * library's `MangaDetailData`; declared here so the provider package needs no
 * dependency on a feature package.
 */
export function buildMangaDetailData(
  mangadexMangaId: string,
  details: ProviderDetails,
  chapters: readonly ProviderChapter[],
) {
  const manga = providerDetailsToMangaIdentity(mangadexMangaId, details);
  const mappedChapters = chapters.map((chapter) =>
    providerChapterToChapter(mangadexMangaId, chapter),
  );
  return {
    manga,
    chapters: mappedChapters,
    libraryEntry: undefined,
    continueChapterId: mappedChapters[0]?.id,
  };
}

/** Maps provider pages onto the app's chapter-page rows, with stable ids. */
export function toMangadexChapterPages(
  mangadexChapterId: string,
  pages: readonly ProviderPage[],
): readonly ChapterPage[] {
  return pages.map((page) => ({
    id: toMangadexChapterPageId(mangadexChapterId, page.index),
    index: page.index,
    image: {
      url: page.imageUrl,
      ...(page.referer !== undefined ? { referer: page.referer } : {}),
      ...(page.locatorExpiresAt !== undefined ? { locatorExpiresAt: page.locatorExpiresAt } : {}),
    },
  }));
}
