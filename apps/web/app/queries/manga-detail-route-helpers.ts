import { msg } from '@lingui/core/macro';
import type { AppDrizzleDb } from '@app/db';
import type { QueryClient } from '@tanstack/react-query';
import {
  chaptersForMapping,
  chapterRowCounter,
  libraryQueryKeys,
  markPreviousChaptersRead,
  setChapterRead,
  type ChapterLanguageOption,
  type LibraryOrganizationAction,
  type MangaDetailData,
  type MangaDetailRelatedState,
} from '@/features/library';
import { searchQueryKeys } from '@/features/search';
import type { ProviderUiInfo } from '@app/extensions';
import {
  refreshLibraryUnreadCount,
  setDefaultProviderMapping,
  setMangaChapterSelection,
  setLibraryEntryActiveProviderMapping,
  setMangaCoverOverride,
  setPreferredChapterSource,
} from '@app/db';
import {
  classifyAppError,
  normalizeChapterLanguage,
  normalizeDeclaredLanguages,
  resolveChapterLanguage,
  resolveContentSelection,
  singleDeclaredLanguage,
  UNKNOWN_LANGUAGE_TAG,
  type AppSettings,
  type CategoryId,
  type Chapter,
  type ChapterId,
  type ContentSelection,
  type ContentSelectionResolution,
  type MangaId,
  type MangaIdentity,
  type MangaProviderMapping,
  type ProviderCapabilityKey,
  type ProviderMappingId,
  type ProviderSettingsValues,
} from '@app/shared';
import { i18n } from '@/i18n/runtime';
import { failureMessage } from '../lib/app-feedback.js';
import { classifiedFailureText } from '../lib/failure-copy.js';
import type { ProviderRelatedKind } from './provider-query-options.js';

export type ProviderAction =
  | { readonly type: 'select'; readonly mappingId: ProviderMappingId }
  | { readonly type: 'default'; readonly mappingId: ProviderMappingId }
  | { readonly type: 'preferred'; readonly mappingId: ProviderMappingId };

export type ChapterAction =
  | { readonly type: 'set'; readonly chapterId: ChapterId; readonly read: boolean }
  | { readonly type: 'previous'; readonly chapterId: ChapterId };

export function isDbReady(db: AppDrizzleDb | null, status: string): boolean {
  return status === 'ready' && db !== null;
}

export function isPageLoading(status: string, queryLoading: boolean): boolean {
  return status === 'loading' || queryLoading;
}

export function isPageError(status: string, queryError: boolean): boolean {
  return status === 'error' || queryError;
}

export function detailOrNull(data: MangaDetailData | null | undefined): MangaDetailData | null {
  return data ?? null;
}

export function invalidateMangaCaches(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: libraryQueryKeys.all });
}

/** A merge or split moves rows between titles, so every local surface refreshes. */
export function invalidateIdentityMergeCaches(queryClient: QueryClient): void {
  invalidateMangaCaches(queryClient);
  void queryClient.invalidateQueries({ queryKey: libraryQueryKeys.allDuplicates() });
  void queryClient.invalidateQueries({ queryKey: searchQueryKeys.all });
}

function requireDb(db: AppDrizzleDb | null): AppDrizzleDb {
  if (db === null) {
    throw new Error(
      i18n._(msg({ id: 'detail.dbNotReady', message: 'Local database is not ready.' })),
    );
  }
  return db;
}

/** The card badge follows the mapping the user asked to read from. */
async function refreshUnreadForMapping(
  db: AppDrizzleDb,
  mangaId: MangaId,
  mappingId: ProviderMappingId,
): Promise<void> {
  await refreshLibraryUnreadCount(db, mangaId, mappingId);
}

export async function runProviderAction(
  db: AppDrizzleDb | null,
  mangaId: MangaId,
  data: MangaDetailData | null | undefined,
  action: ProviderAction,
): Promise<void> {
  const ready = requireDb(db);
  if (action.type === 'select') {
    if (data?.libraryEntry !== undefined) {
      const result = await setLibraryEntryActiveProviderMapping(
        ready,
        data.libraryEntry.id,
        action.mappingId,
      );
      if (!result.ok) throw new Error(result.error.message);
      await refreshUnreadForMapping(ready, mangaId, action.mappingId);
      return;
    }
    // Outside the library there is no active-mapping column, so the switch is
    // kept as the preferred reading source instead of vanishing on reload.
    const preferred = await setPreferredChapterSource(ready, mangaId, action.mappingId);
    if (!preferred.ok) throw new Error(preferred.error.message);
    return;
  }

  if (action.type === 'default') {
    const result = await setDefaultProviderMapping(ready, mangaId, action.mappingId);
    if (!result.ok) throw new Error(result.error.message);
    return;
  }

  const result = await setPreferredChapterSource(ready, mangaId, action.mappingId);
  if (!result.ok) throw new Error(result.error.message);
  // Choosing a chapter source means the user wants to read from it now.
  if (data?.libraryEntry !== undefined) {
    const active = await setLibraryEntryActiveProviderMapping(
      ready,
      data.libraryEntry.id,
      action.mappingId,
    );
    if (!active.ok) throw new Error(active.error.message);
  }
  await refreshUnreadForMapping(ready, mangaId, action.mappingId);
}

export async function runCoverAction(
  db: AppDrizzleDb | null,
  mangaId: MangaId,
  coverImageUrl: string | undefined,
): Promise<void> {
  const result = await setMangaCoverOverride(requireDb(db), mangaId, coverImageUrl);
  if (!result.ok) throw new Error(result.error.message);
}

export async function runChapterAction(
  db: AppDrizzleDb | null,
  mangaId: MangaId,
  action: ChapterAction,
): Promise<void> {
  const ready = requireDb(db);
  const result =
    action.type === 'previous'
      ? await markPreviousChaptersRead(ready, mangaId, action.chapterId)
      : await setChapterRead(ready, mangaId, action.chapterId, action.read);
  if (!result.ok) throw new Error(result.error.message);
}

export function anyActionPending(flags: readonly boolean[]): boolean {
  return flags.some(Boolean);
}

export function categoriesChangeHandler(
  data: MangaDetailData | null | undefined,
  mutateAsync: (
    action: Extract<LibraryOrganizationAction, { type: 'set_entry_categories' }>,
  ) => Promise<void>,
): (categoryIds: readonly CategoryId[]) => Promise<void> | undefined {
  return (categoryIds) => {
    const entryId = data?.libraryEntry?.id;
    if (entryId === undefined) return undefined;
    return mutateAsync({ type: 'set_entry_categories', entryIds: [entryId], categoryIds });
  };
}

export function providerCapability(
  provider: ProviderUiInfo | undefined,
  capability: ProviderCapabilityKey,
): boolean {
  if (provider === undefined || !provider.enabled) return false;
  return provider.capabilities[capability] === true;
}

export function canLoadRelated(
  provider: ProviderUiInfo | undefined,
  mapping: MangaProviderMapping | undefined,
  kind: ProviderRelatedKind,
  ready: boolean,
): boolean {
  return (
    ready &&
    mapping !== undefined &&
    providerCapability(
      provider,
      kind === 'recommendations' ? 'metadata.recommendations' : 'metadata.relatedTitles',
    )
  );
}

export function canHydrateChapters(
  provider: ProviderUiInfo | undefined,
  mapping: MangaProviderMapping | undefined,
  ready: boolean,
  hasLocalChapters: boolean,
): boolean {
  return (
    ready &&
    !hasLocalChapters &&
    mapping !== undefined &&
    providerCapability(provider, 'metadata.chapters')
  );
}

/**
 * The languages a title can be read in: the saved ones with their chapter counts, then, when the
 * source can be asked, the others it says this title has. Never the languages the source publishes
 * in general. A base tag counts its variants, as the list does.
 */
export function chapterLanguageOptions(input: {
  readonly chapters: MangaDetailData['chapters'];
  readonly mappingId: ProviderMappingId | undefined;
  /** What the source says about this title; undefined when it says nothing. */
  readonly available: readonly string[] | undefined;
  readonly canFetch: boolean;
  /** Declared languages of the mapping's source, used to fall back cached `'und'` rows. */
  readonly providerLanguages?: readonly string[] | undefined;
}): readonly ChapterLanguageOption[] {
  const fallback = singleDeclaredLanguage(input.providerLanguages);
  const rawChapters = chaptersForMapping(input.chapters, input.mappingId);
  const chapters =
    fallback === undefined
      ? rawChapters
      : rawChapters.map((chapter) =>
          normalizeChapterLanguage(chapter.language) === UNKNOWN_LANGUAGE_TAG
            ? { ...chapter, language: fallback }
            : chapter,
        );
  const tags = normalizeDeclaredLanguages([
    ...localChapterLanguagesFor(chapters, undefined),
    ...(input.canFetch ? (input.available ?? []) : []),
  ]);
  const countRows = chapterRowCounter(chapters);
  return tags.map((tag) => {
    const count = countRows([tag]);
    return count === 0 ? { tag } : { tag, count };
  });
}

export async function runChapterLanguageAction(
  db: AppDrizzleDb | null,
  mangaId: MangaId,
  selection: ContentSelection | undefined,
): Promise<void> {
  const result = await setMangaChapterSelection(requireDb(db), mangaId, selection);
  if (!result.ok) throw new Error(result.error.message);
}

/** Kept outside `libraryQueryKeys.all`: hydrating invalidates the library, not itself. */
export function chapterHydrationQueryKey(
  mangaId: MangaId,
  mapping: MangaProviderMapping | undefined,
  selectionScopeKey: string,
): readonly unknown[] {
  return ['manga-detail-chapters', mangaId, mapping?.id ?? 'none', selectionScopeKey];
}

export function queryErrorMessage(error: unknown, fallbackMessage: string): string | undefined {
  if (error === null || error === undefined) return undefined;
  return failureMessage(error, fallbackMessage);
}

/**
 * The user-safe text for a source load that failed with nothing saved locally.
 * A source that says the title does not exist is the not-found page instead,
 * since retrying cannot help there.
 */
export function sourceLoadError(
  failed: boolean,
  error: unknown,
  fallbackMessage: string,
): string | undefined {
  if (!failed) return undefined;
  const failure = classifyAppError(error, {
    online: globalThis.navigator.onLine,
    fallbackMessage,
  });
  return failure.code === 'not-found' ? undefined : classifiedFailureText(failure);
}

export function relatedQueryKey(
  mangaId: MangaId,
  kind: 'recommendations' | 'related',
  mapping: MangaProviderMapping | undefined,
  selectionScopeKey: string,
): readonly unknown[] {
  return [...libraryQueryKeys.detail(mangaId), kind, mapping?.id ?? 'none', selectionScopeKey];
}

export interface RelatedQueryState {
  readonly data: readonly MangaIdentity[] | undefined;
  readonly isLoading: boolean;
  readonly error: unknown;
  readonly refetch: () => unknown;
}

function toRelatedState(
  query: RelatedQueryState,
  fallbackMessage: string,
): MangaDetailRelatedState {
  return {
    ...(query.data === undefined ? {} : { items: query.data }),
    isLoading: query.isLoading,
    ...(query.error === null || query.error === undefined
      ? {}
      : {
          error: failureMessage(query.error, fallbackMessage),
        }),
    onRetry: () => {
      void query.refetch();
    },
  };
}

export function pickRelatedProps(input: {
  readonly canRecommend: boolean;
  readonly canRelate: boolean;
  readonly recommendations: RelatedQueryState;
  readonly relatedTitles: RelatedQueryState;
  readonly fallbackMessage: string;
}): {
  readonly recommendations?: MangaDetailRelatedState;
  readonly relatedTitles?: MangaDetailRelatedState;
} {
  return {
    ...(input.canRecommend
      ? { recommendations: toRelatedState(input.recommendations, input.fallbackMessage) }
      : {}),
    ...(input.canRelate
      ? { relatedTitles: toRelatedState(input.relatedTitles, input.fallbackMessage) }
      : {}),
  };
}

export function goBackOrLibrary(options: {
  readonly canGoBack: () => boolean;
  readonly back: () => void;
  readonly openLibrary: () => void;
}): void {
  if (options.canGoBack()) {
    options.back();
    return;
  }
  options.openLibrary();
}

export interface MigrationHandoffSearch {
  readonly ids: readonly string[];
  readonly source: string;
}

/**
 * The single-title migration hand-off. The canonical manga id travels through
 * the same `ids` contract as the library batch, so the migration page binds
 * exactly this title; the active mapping's provider is its source.
 */
export function buildMigrationHandoff(
  mangaId: MangaId,
  sourceProviderId: string,
): MigrationHandoffSearch {
  return { ids: [String(mangaId)], source: sourceProviderId };
}

/**
 * Resolves cached `'und'` chapters whose provider declares exactly one canonical
 * language to that language, leaving multi-language providers' `'und'` rows intact.
 */
export function withProviderChapterLanguages(
  chapters: readonly Chapter[],
  mappings: readonly MangaProviderMapping[] | undefined,
  providers: readonly Pick<ProviderUiInfo, 'id' | 'languages'>[] | undefined,
): readonly Chapter[] {
  if (chapters.length === 0 || providers === undefined || providers.length === 0) return chapters;
  const singleByProvider = new Map<string, string>();
  for (const provider of providers) {
    const single = singleDeclaredLanguage(provider.languages);
    if (single !== undefined) singleByProvider.set(provider.id, single);
  }
  if (singleByProvider.size === 0) return chapters;
  const providerByMapping = new Map<string, string>();
  for (const mapping of mappings ?? []) {
    providerByMapping.set(String(mapping.id), String(mapping.providerId));
  }
  const fallbackFor = (chapter: Chapter): string | undefined => {
    if (normalizeChapterLanguage(chapter.language) !== UNKNOWN_LANGUAGE_TAG) return undefined;
    const providerId =
      chapter.providerId !== undefined
        ? String(chapter.providerId)
        : chapter.providerMappingId !== undefined
          ? providerByMapping.get(String(chapter.providerMappingId))
          : undefined;
    return providerId === undefined ? undefined : singleByProvider.get(providerId);
  };
  if (!chapters.some((chapter) => fallbackFor(chapter) !== undefined)) return chapters;
  return chapters.map((chapter) => {
    const fallback = fallbackFor(chapter);
    return fallback === undefined ? chapter : { ...chapter, language: fallback };
  });
}

export function localChapterLanguagesFor(
  chapters: MangaDetailData['chapters'],
  mappingId: ProviderMappingId | undefined,
  providerLanguages?: readonly string[],
): readonly string[] {
  const relevant =
    mappingId === undefined
      ? chapters
      : chapters.filter((chapter) => chapter.providerMappingId === mappingId);
  return normalizeDeclaredLanguages(
    relevant.map((chapter) =>
      resolveChapterLanguage(chapter.language, { declaredLanguages: providerLanguages }),
    ),
  );
}

export function detailSelectionFor(input: {
  readonly appSettings: AppSettings | undefined;
  readonly providerInfo: readonly ProviderUiInfo[] | undefined;
  readonly providerSettings: ProviderSettingsValues | undefined;
  readonly mapping: MangaProviderMapping | undefined;
  readonly provider: ProviderUiInfo | undefined;
  readonly localLanguages?: readonly string[] | undefined;
  /** The title's own chapter languages, which win over the source and app settings. */
  readonly title?: ContentSelection | undefined;
}): ContentSelectionResolution | undefined {
  if (input.appSettings === undefined) return undefined;
  if (
    input.mapping !== undefined &&
    (input.providerInfo === undefined || input.providerSettings === undefined)
  ) {
    return undefined;
  }
  return resolveContentSelection({
    app: input.appSettings.contentLanguages,
    override: input.providerSettings?.contentSelection,
    title: input.title,
    declaredLanguages: normalizeDeclaredLanguages([
      ...(input.provider?.languages ?? []),
      ...(input.localLanguages ?? []),
    ]),
  });
}
