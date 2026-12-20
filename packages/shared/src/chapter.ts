import type { MangaId, ProviderId, ProviderMappingId } from './manga.js';

declare const chapterIdBrand: unique symbol;
export type ChapterId = string & { readonly [chapterIdBrand]: typeof chapterIdBrand };

declare const chapterPageIdBrand: unique symbol;
export type ChapterPageId = string & {
  readonly [chapterPageIdBrand]: typeof chapterPageIdBrand;
};

export function toChapterId(id: string): ChapterId {
  return id as ChapterId;
}

export function toChapterPageId(id: string): ChapterPageId {
  return id as ChapterPageId;
}

export interface ChapterPageImageMeta {
  readonly url: string;
  readonly width?: number;
  readonly height?: number;
  readonly bytes?: number;
  readonly mimeType?: string;
  /**
   * Typed expiry of the volatile remote locator (ISO-8601 UTC), when the
   * provider supplied one. Absent means no typed expiry signal: reading never
   * infers expiry from a generic HTTP 403/404.
   */
  readonly locatorExpiresAt?: string;
  /**
   * Host-derived Referer for this page's image-byte fetch, set only when the
   * provider pages operation declared `imageReferer: 'origin'`. Absent means
   * the fetch sends no Referer.
   */
  readonly referer?: string;
}

export interface ChapterPage {
  readonly id: ChapterPageId;
  readonly index: number;
  readonly image: ChapterPageImageMeta;
  readonly loadFailed?: boolean;
  readonly retryCount?: number;
  readonly lastErrorCode?: string;
}

export interface Chapter {
  readonly id: ChapterId;
  readonly mangaId: MangaId;
  readonly providerMappingId?: ProviderMappingId;
  readonly providerId?: ProviderId;
  readonly providerChapterId?: string;
  /**
   * The provider's stable release identity within this mapping. A matching
   * release keeps the existing local row (and its progress) even when the
   * request id, title or ordering changes. Defaults to `providerChapterId`.
   */
  readonly releaseId?: string;
  /**
   * Canonical content language of this release (BCP-47-shaped, `und` when the
   * source does not say). Never a display name and never inferred from a title.
   */
  readonly language?: string;
  readonly title: string;
  readonly index: number;
  readonly volume?: string;
  readonly publishedAt?: string;
  readonly pages: readonly ChapterPage[];
  readonly createdAt?: string;
  readonly updatedAt?: string;
}

export interface ReadingProgress {
  readonly readPercent: number;
  readonly lastPageIndex: number;
  readonly completed: boolean;
  readonly startedAt?: string;
  readonly updatedAt?: string;
}

export interface ChapterReadState {
  readonly chapterId: ChapterId;
  readonly mangaId: MangaId;
  readonly providerMappingId?: ProviderMappingId;
  readonly progress: ReadingProgress;
}
