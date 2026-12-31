import type {
  Chapter,
  ChapterId,
  ChapterPage,
  ChapterPageId,
  MangaId,
  MangaIdentity,
  MangaTitle,
} from '@app/shared';
import {
  resolveChapterLanguage,
  toChapterId,
  toChapterPageId,
  toMangaId,
  toProviderId,
  toProviderMangaId,
  toProviderMappingId,
} from '@app/shared';
import type {
  ProviderChapter,
  ProviderDetails,
  ProviderPage,
  ProviderSearchResultItem,
} from '@app/extensions-sdk';
import { seriesFactsOf } from './series-facts.js';

/**
 * App-side id conventions for one recipe provider. Prefixed with the provider
 * id so two recipes cannot collide, and stable across reloads so a re-read
 * chapter reuses its rows. The raw ids are opaque strings the recipe maps.
 */
function mangaPrefix(providerId: string): string {
  return `rcp-${providerId}-`;
}

function chapterPrefix(providerId: string): string {
  return `rcp-${providerId}-ch-`;
}

function pagePrefix(providerId: string): string {
  return `rcp-${providerId}-page-`;
}

export function toRecipeAppMangaId(providerId: string, providerMangaId: string): MangaId {
  return toMangaId(`${mangaPrefix(providerId)}${providerMangaId}`);
}

export function parseRecipeAppMangaId(providerId: string, mangaId: MangaId): string | null {
  const prefix = mangaPrefix(providerId);
  const raw = String(mangaId);
  return raw.startsWith(prefix) ? raw.slice(prefix.length) : null;
}

function isRecipeAppMangaId(providerId: string, mangaId: MangaId): boolean {
  return parseRecipeAppMangaId(providerId, mangaId) !== null;
}

function toRecipeAppChapterId(providerId: string, releaseId: string): ChapterId {
  return toChapterId(`${chapterPrefix(providerId)}${releaseId}`);
}

function parseRecipeAppChapterId(providerId: string, chapterId: ChapterId): string | null {
  const prefix = chapterPrefix(providerId);
  const raw = String(chapterId);
  return raw.startsWith(prefix) ? raw.slice(prefix.length) : null;
}

function toRecipeAppPageId(providerId: string, releaseId: string, index: number): ChapterPageId {
  return toChapterPageId(`${pagePrefix(providerId)}${releaseId}-${index}`);
}

function mappingFor(providerId: string, providerMangaId: string, title: string, sourceUrl: string) {
  return {
    id: toProviderMappingId(`rcp-${providerId}-map-${providerMangaId}`),
    providerId: toProviderId(providerId),
    providerMangaId: toProviderMangaId(providerMangaId),
    providerTitle: title,
    providerUrl: sourceUrl,
  } as const;
}

/**
 * Everything the app's provider binding needs to turn SDK values into app
 * records, without knowing anything recipe-specific.
 */
export interface RecipeIdentityMapping {
  readonly isAppMangaId: (mangaId: MangaId) => boolean;
  readonly parseAppMangaId: (mangaId: MangaId) => string | null;
  readonly parseAppChapterId: (chapterId: ChapterId) => string | null;
  readonly toSearchIdentities: (
    items: readonly ProviderSearchResultItem[],
  ) => readonly MangaIdentity[];
  readonly toMangaDetailData: (
    providerMangaId: string,
    details: ProviderDetails,
    chapters: readonly ProviderChapter[],
  ) => {
    readonly manga: MangaIdentity;
    readonly chapters: readonly Chapter[];
    readonly libraryEntry: undefined;
    readonly continueChapterId: ChapterId | undefined;
  };
  readonly toChapter: (providerMangaId: string, chapter: ProviderChapter) => Chapter;
  readonly toChapterPages: (
    releaseId: string,
    pages: readonly ProviderPage[],
  ) => readonly ChapterPage[];
}

function titlesOf(details: ProviderDetails): MangaTitle[] {
  return details.titles.map((title) => ({
    value: title.value,
    ...(title.locale !== undefined ? { locale: title.locale } : {}),
  }));
}

export function createRecipeIdentityMapping(
  providerId: string,
  sourceUrl: string,
  options?: { readonly languages?: readonly string[] },
): RecipeIdentityMapping {
  const provider = toProviderId(providerId);
  const declaredLanguages = options?.languages;

  const baseManga = (providerMangaId: string, title: string): MangaIdentity => {
    const mapping = mappingFor(providerId, providerMangaId, title, sourceUrl);
    return {
      id: toRecipeAppMangaId(providerId, providerMangaId),
      canonicalTitle: title,
      alternativeTitles: [],
      authors: [],
      artists: [],
      tags: [],
      status: 'unknown',
      contentRating: 'unknown',
      providerMappings: [mapping],
      defaultProviderMappingId: mapping.id,
      merged: false,
    };
  };

  const toChapter = (providerMangaId: string, chapter: ProviderChapter): Chapter => {
    const releaseId = chapter.releaseId ?? chapter.id;
    return {
      id: toRecipeAppChapterId(providerId, releaseId),
      mangaId: toRecipeAppMangaId(providerId, providerMangaId),
      providerId: provider,
      providerChapterId: chapter.id,
      releaseId,
      language: resolveChapterLanguage(chapter.language, { declaredLanguages }),
      title: chapter.title,
      index: chapter.index,
      ...(chapter.volume !== undefined ? { volume: chapter.volume } : {}),
      ...(chapter.publishedAt !== undefined ? { publishedAt: chapter.publishedAt } : {}),
      pages: [],
    };
  };

  return {
    isAppMangaId: (mangaId) => isRecipeAppMangaId(providerId, mangaId),
    parseAppMangaId: (mangaId) => parseRecipeAppMangaId(providerId, mangaId),
    parseAppChapterId: (chapterId) => parseRecipeAppChapterId(providerId, chapterId),
    toSearchIdentities: (items) =>
      items.map((item) => {
        const manga = baseManga(String(item.providerMangaId), item.title);
        return {
          ...manga,
          ...seriesFactsOf(item),
          ...(item.description !== undefined ? { description: item.description } : {}),
          ...(item.coverUrl !== undefined ? { coverImageUrl: item.coverUrl } : {}),
          ...(item.communityScore !== undefined ? { communityScore: item.communityScore } : {}),
          ...(item.chapterCount !== undefined ? { chapterCount: item.chapterCount } : {}),
          ...(item.latestChapter !== undefined ? { latestChapter: item.latestChapter } : {}),
          ...(item.latestChapterAt !== undefined ? { latestChapterAt: item.latestChapterAt } : {}),
        };
      }),
    toMangaDetailData: (providerMangaId, details, chapters) => {
      const canonicalTitle = details.titles[0]?.value ?? 'Untitled';
      const mapping = {
        ...mappingFor(providerId, providerMangaId, canonicalTitle, sourceUrl),
        ...(details.availableLanguages !== undefined
          ? { availableLanguages: details.availableLanguages }
          : {}),
      };
      const manga: MangaIdentity = {
        ...baseManga(providerMangaId, canonicalTitle),
        alternativeTitles: titlesOf(details).slice(1),
        authors: (details.authors ?? []).map((name) => ({ name })),
        artists: (details.artists ?? []).map((name) => ({ name })),
        ...seriesFactsOf(details),
        contentRating: details.contentRating ?? 'unknown',
        ...(details.description !== undefined ? { description: details.description } : {}),
        ...(details.coverUrl !== undefined ? { coverImageUrl: details.coverUrl } : {}),
        providerMappings: [mapping],
        defaultProviderMappingId: mapping.id,
      };
      const mappedChapters = chapters.map((chapter) => toChapter(providerMangaId, chapter));
      return {
        manga,
        chapters: mappedChapters,
        libraryEntry: undefined,
        continueChapterId: mappedChapters[0]?.id,
      };
    },
    toChapter,
    toChapterPages: (releaseId, pages) =>
      pages.map((page) => ({
        id: toRecipeAppPageId(providerId, releaseId, page.index),
        index: page.index,
        image: {
          url: page.imageUrl,
          ...(page.referer !== undefined ? { referer: page.referer } : {}),
          ...(page.locatorExpiresAt !== undefined
            ? { locatorExpiresAt: page.locatorExpiresAt }
            : {}),
        },
      })),
  };
}
