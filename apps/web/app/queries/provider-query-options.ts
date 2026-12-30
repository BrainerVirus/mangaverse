import type { AppDrizzleDb } from '@app/db/browser';
import {
  getChapter,
  getChapterPageLocator,
  getLibraryEntryForManga,
  getMangaIdentity,
  refreshLibraryUnreadCount,
  replaceChapterPageLocators,
  upsertChaptersBatch,
} from '@app/db/browser';
import {
  applyExplicitContentGate,
  loadProviderSettings,
  recordProviderFailure,
} from '@app/extensions';
import type {
  ProviderChapter,
  ProviderContext,
  ProviderContract,
  ProviderDetails,
  ProviderPage,
} from '@app/extensions-sdk';
import { normalizeProviderError } from '@app/extensions-sdk/errors';
import type { MangaDetailData } from '@/features/library';
import type {
  ChapterId,
  ChapterPage,
  ContentSelection,
  MangaId,
  MangaIdentity,
  MangaProviderMapping,
  ProviderCapabilityKey,
} from '@app/shared';
import {
  createAppError,
  err,
  hasProviderCapability,
  isCancellationError,
  isLocatorExpired,
  ok,
  rateLimitFailureOf,
  toProviderMangaId,
  type AppResult,
} from '@app/shared';

import { trackAnswerDate } from '../lib/answer-date.js';
import {
  persistChapterPagesToDb,
  persistMangaDetailToDb,
  shouldRefreshMangaDetail,
} from '../lib/manga-detail-persist.js';
import { providerCallError } from '../lib/provider-failure.js';
import {
  canRunRecipeOnThisRuntime,
  getBindingForChapterId,
  getRefusalForChapterId,
  getProviderBinding,
  listProviderBindings,
  readInstalledExtensions,
  resolveInstalledProvider,
  type ProviderAppBinding,
} from '../lib/provider-registry.js';
import { loadProviderCallSelection } from '../lib/provider-selection.js';
import { noteProviderFailure, noteProviderSuccess } from '../lib/provider-source-status.js';

/** App search page size for remote results, kept in step with the discover grid. */
const REMOTE_SEARCH_LIMIT = 24;

/**
 * A detail fetch whose chapter feed failed left the metadata already fetched;
 * the next retry within this window reuses it instead of calling `/manga/{id}`
 * again. Cleared once the feed succeeds (or expires), capped so a burst cannot
 * hold unbounded state.
 */
const DETAIL_RETRY_CACHE_TTL_MS = 5 * 60_000;
const DETAIL_RETRY_CACHE_MAX = 100;
const recentDetails = new Map<string, { readonly details: ProviderDetails; readonly at: number }>();

function detailRetryKey(providerId: string, providerMangaId: string): string {
  return `${providerId}:${providerMangaId}`;
}

function cacheRecentDetails(key: string, details: ProviderDetails): void {
  recentDetails.set(key, { details, at: Date.now() });
  while (recentDetails.size > DETAIL_RETRY_CACHE_MAX) {
    const oldest = recentDetails.keys().next().value;
    if (oldest === undefined) break;
    recentDetails.delete(oldest);
  }
}

function recentDetailsFor(key: string): ProviderDetails | undefined {
  const cached = recentDetails.get(key);
  if (cached === undefined) return undefined;
  if (Date.now() - cached.at > DETAIL_RETRY_CACHE_TTL_MS) {
    recentDetails.delete(key);
    return undefined;
  }
  return cached.details;
}

async function providerContext(
  db: AppDrizzleDb,
  providerId: string,
  signal?: AbortSignal,
  explicitContent = false,
  searchLanguage?: string,
  title?: ContentSelection,
): Promise<{ ctx: ProviderContext; provider: ProviderContract } | null> {
  // Job-start check (S15): a held or revoked provider rejects typed here
  // (resolveInstalledProvider); stored chapters never reach this seam.
  const provider = await resolveInstalledProvider(db, providerId);
  if (provider === null) {
    return null;
  }
  const settings = applyExplicitContentGate(
    await loadProviderSettings(db, providerId),
    explicitContent,
  );
  const selection = await loadProviderCallSelection({
    db,
    manifestLanguages: provider.manifest.languages,
    settings,
    ...(searchLanguage === undefined ? {} : { searchLanguage }),
    title,
  });
  const ctx: ProviderContext = {
    manifest: provider.manifest,
    providerId,
    settings,
    contentSelection: selection.contentSelection,
    contentSelectionResolution: selection.resolution,
    ...(signal !== undefined ? { signal } : {}),
  };
  return { ctx, provider };
}

export interface SearchProviderInfo {
  readonly providerId: string;
  readonly label: string;
}

/**
 * Installed, enabled providers that declare `discovery.search`. Disabled or
 * non-search providers never enter the search fan-out.
 */
export async function listSearchProviders(db: AppDrizzleDb): Promise<SearchProviderInfo[]> {
  const installed = await readInstalledExtensions(db);
  return listProviderBindings()
    .filter((binding) => {
      const entry = installed.find(
        (item) => String(item.manifest.id) === binding.providerId && item.enabled,
      );
      return (
        entry !== undefined &&
        hasProviderCapability(entry.manifest, 'discovery.search') &&
        canRunRecipeOnThisRuntime(entry.manifest)
      );
    })
    .map((binding) => {
      const entry = installed.find((item) => String(item.manifest.id) === binding.providerId);
      return { providerId: binding.providerId, label: entry?.manifest.name ?? binding.providerId };
    });
}

/** One provider's search results as canonical identities (never persisted here). */
export async function fetchProviderSearchIdentities(
  db: AppDrizzleDb,
  providerId: string,
  query: string,
  signal?: AbortSignal,
  explicitContent = false,
  searchLanguage?: string,
): Promise<readonly MangaIdentity[]> {
  const trimmed = query.trim();
  if (trimmed.length === 0) return [];

  const context = await providerContext(db, providerId, signal, explicitContent, searchLanguage);
  const binding = getProviderBinding(providerId);
  if (context === null || binding === null || context.provider.search === undefined) return [];
  if (context.ctx.contentSelectionResolution?.noMatch === true) return [];

  try {
    const answer = trackAnswerDate();
    const result = await context.provider.search(
      { ...context.ctx, onAnswerAge: answer.onAnswerAge },
      { query: trimmed, limit: REMOTE_SEARCH_LIMIT },
    );
    noteProviderSuccess(db, providerId, answer);
    return answer.date(binding.toSearchIdentities(result.items));
  } catch (error) {
    // A cancelled query is not a provider failure; React Query drops it.
    if (signal?.aborted === true || isCancellationError(error)) throw error;
    const failure = {
      providerId,
      operation: 'search',
      error,
      ...(signal !== undefined ? { signal } : {}),
    } as const;
    noteProviderFailure(db, failure);
    await recordProviderFailure(db, failure);
    throw providerCallError(error, providerId);
  }
}

/**
 * Resolves a provider-sourced manga through the installed provider and persists
 * it, then returns the refreshed local detail so library state stays authoritative.
 */
export async function fetchProviderMangaDetail(
  db: AppDrizzleDb,
  binding: ProviderAppBinding,
  mangaId: MangaId,
  local: MangaDetailData | null,
  signal?: AbortSignal,
  /** Short waits for a request nobody is waiting for; its failure is not the source's record. */
  background?: Pick<ProviderContext, 'timeoutMs' | 'maxGateWaitMs'>,
): Promise<MangaDetailData | null> {
  const providerMangaId = binding.parseAppMangaId(mangaId);
  if (providerMangaId === null) return null;

  const context = await providerContext(db, binding.providerId, signal);
  if (context === null || context.provider.getDetails === undefined) return null;
  if (!shouldRefreshMangaDetail(local)) return null;

  const providerId = toProviderMangaId(providerMangaId);
  const retryKey = detailRetryKey(binding.providerId, String(providerMangaId));
  const cachedDetails = recentDetailsFor(retryKey);
  const getChapters = context.provider.getChapters;
  // The title's own language is for its chapters only: its name and synopsis follow the settings.
  const title = local?.manga.chapterSelection;
  const detailsCtx = { ...context.ctx, ...background };
  const chaptersCtx =
    title === undefined
      ? detailsCtx
      : {
          ...((await providerContext(db, binding.providerId, signal, false, undefined, title))
            ?.ctx ?? context.ctx),
          ...background,
        };
  const canFetchChapters =
    getChapters !== undefined && chaptersCtx.contentSelectionResolution?.noMatch !== true;

  const detailsAnswer = trackAnswerDate();
  const chaptersAnswer = trackAnswerDate();
  const detailsPromise: Promise<ProviderDetails> =
    cachedDetails !== undefined
      ? // The metadata succeeded on the previous attempt; only the chapter feed
        // failed (for example a rate limit), so do not redo the detail request.
        Promise.resolve(cachedDetails)
      : context.provider.getDetails(
          { ...detailsCtx, onAnswerAge: detailsAnswer.onAnswerAge },
          providerId,
        );
  const chaptersPromise: Promise<readonly ProviderChapter[]> = canFetchChapters
    ? getChapters.call(
        context.provider,
        { ...chaptersCtx, onAnswerAge: chaptersAnswer.onAnswerAge },
        providerId,
      )
    : Promise.resolve([]);

  const [detailsOutcome, chaptersOutcome] = await Promise.allSettled([
    detailsPromise,
    chaptersPromise,
  ]);

  if (detailsOutcome.status === 'rejected') {
    if (signal?.aborted === true || isCancellationError(detailsOutcome.reason)) {
      throw detailsOutcome.reason;
    }
    const failure = {
      providerId: binding.providerId,
      operation: 'details',
      error: detailsOutcome.reason,
      ...(signal !== undefined ? { signal } : {}),
    } as const;
    if (background === undefined) {
      noteProviderFailure(db, failure);
      await recordProviderFailure(db, failure);
    }
    throw providerCallError(detailsOutcome.reason, binding.providerId);
  }

  const details = detailsOutcome.value;
  if (cachedDetails === undefined) {
    noteProviderSuccess(db, binding.providerId, detailsAnswer);
    cacheRecentDetails(retryKey, details);
  }

  if (chaptersOutcome.status === 'rejected') {
    if (signal?.aborted === true || isCancellationError(chaptersOutcome.reason)) {
      throw chaptersOutcome.reason;
    }
    // Keep the metadata only across a rate-limited retry; an ordinary
    // transient failure re-fetches both halves on the next attempt.
    if (rateLimitFailureOf(chaptersOutcome.reason) === undefined) recentDetails.delete(retryKey);
    const failure = {
      providerId: binding.providerId,
      operation: 'chapters',
      error: chaptersOutcome.reason,
      ...(signal !== undefined ? { signal } : {}),
    } as const;
    if (background === undefined) {
      noteProviderFailure(db, failure);
      await recordProviderFailure(db, failure);
    }
    throw providerCallError(chaptersOutcome.reason, binding.providerId);
  }

  if (canFetchChapters) {
    noteProviderSuccess(db, binding.providerId, chaptersAnswer);
  }
  recentDetails.delete(retryKey);
  const chapters = chaptersOutcome.value;

  const remote = binding.toMangaDetailData(providerMangaId, details, chapters);
  await persistMangaDetailToDb(db, remote);

  const { fetchMangaDetail } = await import('@/features/library/fetch-manga-detail.js');
  const refreshed = await fetchMangaDetail(db, mangaId);
  // The post-persist read is authoritative for library and read state: the
  // pre-request snapshot predates anything written while the provider call ran.
  return refreshed ?? remote;
}

export type ProviderRelatedKind = 'recommendations' | 'relatedTitles';

const RELATED_CAPABILITY: Readonly<Record<ProviderRelatedKind, ProviderCapabilityKey>> = {
  recommendations: 'metadata.recommendations',
  relatedTitles: 'metadata.relatedTitles',
};

/**
 * Provider recommendations/related titles for one attached mapping. Returns
 * empty without a call when the provider lacks the capability, so the detail
 * page can hide the section instead of inventing one.
 */
export async function fetchProviderRelatedTitles(
  db: AppDrizzleDb,
  mapping: MangaProviderMapping,
  kind: ProviderRelatedKind,
  signal?: AbortSignal,
): Promise<readonly MangaIdentity[]> {
  const binding = getProviderBinding(String(mapping.providerId));
  if (binding === null) return [];

  const context = await providerContext(db, binding.providerId, signal);
  if (context === null) return [];
  if (context.ctx.contentSelectionResolution?.noMatch === true) return [];
  if (!hasProviderCapability(context.provider.manifest, RELATED_CAPABILITY[kind])) return [];

  const method =
    kind === 'recommendations'
      ? context.provider.getRecommendations
      : context.provider.getRelatedTitles;
  if (method === undefined) return [];

  try {
    const answer = trackAnswerDate();
    const result = await method.call(
      context.provider,
      { ...context.ctx, onAnswerAge: answer.onAnswerAge },
      mapping.providerMangaId,
    );
    noteProviderSuccess(db, binding.providerId, answer);
    return binding.toSearchIdentities(result.items);
  } catch (error) {
    if (signal?.aborted === true || isCancellationError(error)) throw error;
    noteProviderFailure(db, {
      providerId: binding.providerId,
      operation: 'details',
      error,
      ...(signal !== undefined ? { signal } : {}),
    });
    throw providerCallError(error, binding.providerId);
  }
}

/**
 * Hydrates the chapter list for one attached mapping. Only runs when the
 * provider declares `metadata.chapters`; the caller polls the local detail
 * query afterwards instead of trusting the provider response.
 */
export async function ensureProviderChaptersForMapping(
  db: AppDrizzleDb,
  mangaId: MangaId,
  mapping: MangaProviderMapping,
  signal?: AbortSignal,
  /** Asks for these languages in place of the title's own choice, which is left as it is. */
  languages?: ContentSelection,
): Promise<number> {
  const binding = getProviderBinding(String(mapping.providerId));
  if (binding === null) return 0;

  const title = languages ?? (await getMangaIdentity(db, mangaId))?.chapterSelection;
  const context = await providerContext(db, binding.providerId, signal, false, undefined, title);
  if (context === null || context.provider.getChapters === undefined) return 0;
  if (!hasProviderCapability(context.provider.manifest, 'metadata.chapters')) return 0;
  if (context.ctx.contentSelectionResolution?.noMatch === true) return 0;

  try {
    const answer = trackAnswerDate();
    // Only the provider call counts here; a failed local write below does not.
    const chapters = await context.provider
      .getChapters({ ...context.ctx, onAnswerAge: answer.onAnswerAge }, mapping.providerMangaId)
      .catch((error: unknown) => {
        if (signal?.aborted !== true && !isCancellationError(error)) {
          noteProviderFailure(db, {
            providerId: binding.providerId,
            operation: 'chapters',
            error,
            ...(signal !== undefined ? { signal } : {}),
          });
        }
        throw error;
      });
    noteProviderSuccess(db, binding.providerId, answer);
    const batch = chapters.map((chapter) => {
      const mapped = binding.toChapter(String(mapping.providerMangaId), chapter);
      return {
        chapterId: mapped.id,
        mangaId,
        providerMappingId: mapping.id,
        providerId: String(mapping.providerId),
        ...(mapped.providerChapterId !== undefined
          ? { providerChapterId: mapped.providerChapterId }
          : {}),
        ...(mapped.releaseId !== undefined ? { releaseId: mapped.releaseId } : {}),
        ...(mapped.language !== undefined ? { language: mapped.language } : {}),
        title: mapped.title,
        index: mapped.index,
        ...(mapped.volume !== undefined ? { volume: mapped.volume } : {}),
        ...(mapped.publishedAt !== undefined ? { publishedAt: mapped.publishedAt } : {}),
      };
    });
    for (let start = 0; start < batch.length; start += 10_000) {
      // oxlint-disable-next-line eslint/no-await-in-loop
      // react-doctor-disable-next-line react-doctor/async-await-in-loop -- chunked to stay within the data-host procedure cap (10,000 rows per batch)
      const written = await upsertChaptersBatch(db, batch.slice(start, start + 10_000));
      if (!written.ok) throw new Error(written.error.message);
    }
    return chapters.length;
  } catch (error) {
    if (signal?.aborted === true || isCancellationError(error)) throw error;
    throw providerCallError(error, binding.providerId);
  }
}

/**
 * Hydrates one mapping's chapters, then recomputes the badge that mapping
 * drives. The switch handler can only see pre-hydration chapters, so without
 * this second refresh the card would keep the zero it wrote for an empty
 * mapping. Runs even when hydration is skipped for an unsupported provider so
 * the stored count always matches the mapping now being viewed.
 */
export async function hydrateProviderChaptersForMapping(
  db: AppDrizzleDb,
  mangaId: MangaId,
  mapping: MangaProviderMapping,
  signal?: AbortSignal,
  languages?: ContentSelection,
): Promise<number> {
  const written = await ensureProviderChaptersForMapping(db, mangaId, mapping, signal, languages);
  // A hydration started for the previous mapping must not repaint its badge
  // after the user has switched away.
  if (signal?.aborted !== true && (await isActiveMapping(db, mangaId, mapping.id))) {
    await refreshLibraryUnreadCount(db, mangaId, mapping.id);
  }
  return written;
}

async function isActiveMapping(
  db: AppDrizzleDb,
  mangaId: MangaId,
  mappingId: MangaProviderMapping['id'],
): Promise<boolean> {
  const [entry, manga] = await Promise.all([
    getLibraryEntryForManga(db, mangaId),
    getMangaIdentity(db, mangaId),
  ]);
  const preferredId =
    entry?.activeProviderMappingId ??
    manga?.preferredChapterSourceId ??
    manga?.defaultProviderMappingId;
  // A stale active id (for example a restored row whose mapping is gone) must
  // resolve exactly like the detail page and the unread recompute: fall back to
  // the default mapping, then the first attached one, instead of pinning the
  // badge to a mapping that no longer exists.
  const mappings = manga?.providerMappings ?? [];
  const resolvedId =
    mappings.find((mapping) => mapping.id === preferredId)?.id ??
    mappings.find((mapping) => mapping.id === manga?.defaultProviderMappingId)?.id ??
    mappings[0]?.id;
  return (resolvedId ?? preferredId) === mappingId;
}

/**
 * Resolves the upstream chapter identifier to send to `provider.getPages`.
 *
 * A recipe chapter's app id is keyed on its stable `releaseId`, which can
 * differ from the raw request id the provider expects (for example Asura Scans
 * uses its immutable row `id` as `releaseId` and the chapter `number` as
 * `chapterId`). Prefer the stored `providerChapterId`, falling back to the
 * parsed app chapter id for legacy rows or providers where both are identical.
 */
function resolveProviderRequestChapterId(
  chapter: { readonly providerChapterId?: string },
  parsedAppChapterId: string,
): string {
  return chapter.providerChapterId !== undefined && chapter.providerChapterId.trim().length > 0
    ? chapter.providerChapterId
    : parsedAppChapterId;
}

/**
 * Fetches and persists page URLs for a chapter that has none yet, through the
 * provider package that owns the chapter. A chapter no registered provider
 * claims is left alone — its own provider owns that path.
 */
export async function ensureProviderChapterPages(
  db: AppDrizzleDb,
  chapterId: ChapterId,
  signal?: AbortSignal,
): Promise<void> {
  // A chapter that is not provider-sourced is none of this function's business:
  // it returns without touching a provider, and its pages come from whatever
  // provider owns it (ruling s4-leftovers-mangadex-ids). Reaching the
  // provider-unavailable rejection below is what must not happen for a chapter
  // another provider can still fill.
  const binding = getBindingForChapterId(chapterId);
  const parsedChapterId = binding === null ? null : binding.parseAppChapterId(chapterId);
  if (binding === null || parsedChapterId === null) {
    // A held or revoked recipe owns no binding. Its stored pages read without
    // any provider; only a chapter still missing its page list gets the typed
    // refusal instead of a generic missing source (S15).
    const refusal = binding === null ? getRefusalForChapterId(chapterId) : null;
    if (refusal !== null) {
      const stored = await getChapter(db, chapterId);
      if (stored !== undefined && stored.pages.length === 0) throw refusal;
    }
    return;
  }

  const chapter = await getChapter(db, chapterId);
  if (chapter === undefined || chapter.pages.length > 0) return;

  // Same contract for a chapter whose manga identity belongs to no registered
  // provider: this function cannot resolve a provider manga id for it, so it
  // leaves the chapter untouched instead of reporting a failure it cannot fix.
  const providerMangaId = binding.parseAppMangaId(chapter.mangaId);
  if (providerMangaId === null) return;

  const context = await providerContext(db, binding.providerId, signal);
  // A chapter without pages must not fall through as 'No chapters' when the
  // provider that could supply the metadata cannot be resolved: the reader
  // shows a retryable error instead.
  if (context === null || context.provider.getPages === undefined) {
    throw new Error(`${binding.providerId} provider is not available to load this chapter`);
  }

  const requestChapterId = resolveProviderRequestChapterId(chapter, parsedChapterId);

  let pages: readonly ProviderPage[];
  try {
    const answer = trackAnswerDate();
    pages = await context.provider.getPages(
      { ...context.ctx, onAnswerAge: answer.onAnswerAge },
      toProviderMangaId(providerMangaId),
      requestChapterId,
    );
    noteProviderSuccess(db, binding.providerId, answer);
  } catch (error) {
    if (signal?.aborted === true || isCancellationError(error)) throw error;
    const failure = {
      providerId: binding.providerId,
      operation: 'pages',
      error,
      ...(signal !== undefined ? { signal } : {}),
    } as const;
    noteProviderFailure(db, failure);
    await recordProviderFailure(db, failure);
    throw providerCallError(error, binding.providerId);
  }

  await persistChapterPagesToDb(
    db,
    chapter,
    binding.toChapterPages(chapter.releaseId ?? parsedChapterId, pages),
  );
}

const inFlightChapterLocatorRefreshes = new Map<
  string,
  Promise<AppResult<readonly ChapterPage[]>>
>();

async function providerCurrencySnapshot(
  db: AppDrizzleDb,
  providerId: string,
): Promise<string | null> {
  const installed = await readInstalledExtensions(db);
  const entry = installed.find((item) => String(item.manifest.id) === providerId && item.enabled);
  if (entry === undefined) return null;
  if (!canRunRecipeOnThisRuntime(entry.manifest)) return null;
  if (entry.manifest.recipe !== undefined && getProviderBinding(providerId) === null) return null;
  return [
    providerId,
    entry.checksum ?? '',
    entry.manifest.checksum ?? '',
    entry.manifest.version,
    entry.manifest.recipe === undefined ? 'code' : 'recipe',
    entry.sourceUrl,
    entry.updatedAt ?? '',
  ].join('|');
}

async function performProviderPagesRefresh(input: {
  readonly db: AppDrizzleDb;
  readonly providerId: string;
  readonly chapter: NonNullable<Awaited<ReturnType<typeof getChapter>>>;
  readonly binding: ProviderAppBinding;
  readonly requestChapterId: string;
  readonly pageReleaseId: string;
  readonly providerMangaId: string;
  readonly beforeCurrency: string;
}): Promise<AppResult<readonly ChapterPage[]>> {
  const { db, providerId, chapter, binding, requestChapterId, pageReleaseId, providerMangaId } =
    input;
  const context = await providerContext(db, providerId);
  if (context === null || context.provider.getPages === undefined) {
    return err(
      createAppError({
        code: 'page.locator.stale',
        message: 'The page link is no longer authorized for this source.',
        retryable: false,
      }),
    );
  }

  const answer = trackAnswerDate();
  const pagesResult = await Promise.resolve(
    context.provider.getPages(
      { ...context.ctx, onAnswerAge: answer.onAnswerAge },
      toProviderMangaId(providerMangaId),
      requestChapterId,
    ),
  ).then(
    (pages): AppResult<readonly ProviderPage[]> => {
      noteProviderSuccess(db, providerId, answer);
      return ok(pages);
    },
    async (error: unknown) => {
      const failure = {
        providerId,
        operation: 'pages',
        error,
      } as const;
      noteProviderFailure(db, failure);
      await recordProviderFailure(db, failure);
      return err(normalizeProviderError(error, { providerId, operation: 'pages' }));
    },
  );
  if (!pagesResult.ok) return pagesResult;
  const pages = pagesResult.value;

  // Revalidate grant/revision/digest currency before writing refreshed locators:
  // a recipe revocation, digest change or binding rebuild mid-flight must never
  // silently persist or continue on old locators.
  const afterCurrency = await providerCurrencySnapshot(db, providerId);
  const currentBinding = getBindingForChapterId(chapter.id);
  const currentChapter = await getChapter(db, chapter.id);
  if (
    afterCurrency === null ||
    afterCurrency !== input.beforeCurrency ||
    currentBinding !== binding ||
    currentChapter === undefined ||
    currentChapter.providerChapterId !== chapter.providerChapterId ||
    currentChapter.releaseId !== chapter.releaseId ||
    String(currentChapter.mangaId) !== String(chapter.mangaId)
  ) {
    return err(
      createAppError({
        code: 'page.locator.stale',
        message: 'The page link is no longer authorized for this source.',
        retryable: false,
      }),
    );
  }

  const mapped = binding.toChapterPages(pageReleaseId, pages);
  if (mapped.length === 0 || new Set(mapped.map((page) => page.index)).size !== mapped.length) {
    return err(
      createAppError({
        code: 'page.locator.invalid',
        message: 'The provider returned an invalid page locator list.',
        retryable: false,
      }),
    );
  }
  const replaced = await replaceChapterPageLocators(
    db,
    chapter.id,
    mapped.map((page) => ({
      pageIndex: page.index,
      pageId: page.id,
      url: page.image.url,
      ...(page.image.referer !== undefined ? { referer: page.image.referer } : {}),
      ...(page.image.locatorExpiresAt !== undefined
        ? { locatorExpiresAt: page.image.locatorExpiresAt }
        : {}),
    })),
  );
  if (!replaced.ok) return err(replaced.error);
  return ok(mapped);
}

export interface RefreshChapterPageLocatorInput {
  readonly providerId: string;
  readonly mangaId: string;
  readonly chapterId: string;
  readonly pageIndex: number;
  readonly staleUrl: string;
}

/**
 * Bounded at-home locator re-resolve through the provider's pages operation.
 * Re-resolves once for a stale page through a chapter-level single-flight,
 * revalidating the provider grant/revision/digest before and after I/O. The
 * pages operation charges the provider's existing rate gate and worker job /
 * rolling budgets and watchdog; concurrent callers share one in-flight call.
 * Refreshed locators replace rows by stable page identity and the next byte
 * fetch goes through the normal S14c image gate.
 */
export async function refreshProviderChapterPageLocator(
  db: AppDrizzleDb,
  input: RefreshChapterPageLocatorInput,
): Promise<
  AppResult<{ readonly url: string; readonly referer?: string; readonly locatorExpiresAt?: string }>
> {
  const chapterId = input.chapterId as ChapterId;
  const chapter = await getChapter(db, chapterId);
  if (chapter === undefined) {
    return err(
      createAppError({
        code: 'page.locator.stale',
        message: 'The page link is no longer authorized for this source.',
        retryable: false,
      }),
    );
  }
  const binding = getBindingForChapterId(chapter.id);
  const refusal = binding === null ? getRefusalForChapterId(chapter.id) : null;
  if (refusal !== null) return err(refusal);
  if (
    binding === null ||
    binding.providerId !== input.providerId ||
    String(chapter.mangaId) !== String(input.mangaId) ||
    (chapter.providerId !== undefined && String(chapter.providerId) !== input.providerId)
  ) {
    return err(
      createAppError({
        code: 'page.locator.stale',
        message: 'The page link is no longer authorized for this source.',
        retryable: false,
      }),
    );
  }
  const parsedChapterId = binding.parseAppChapterId(chapter.id);
  const providerMangaId = binding.parseAppMangaId(chapter.mangaId);
  if (parsedChapterId === null || providerMangaId === null) {
    return err(
      createAppError({
        code: 'page.locator.stale',
        message: 'The page link is no longer authorized for this source.',
        retryable: false,
      }),
    );
  }
  const requestChapterId = resolveProviderRequestChapterId(chapter, parsedChapterId);
  const pageReleaseId = chapter.releaseId ?? parsedChapterId;

  // Another refresh may already have replaced this locator with a fresh one
  // (for example page 0 refreshed the whole chapter while page 1 raced in).
  const current = await getChapterPageLocator(db, chapter.id, input.pageIndex);
  if (
    current !== undefined &&
    (current.url !== input.staleUrl
      ? !isLocatorExpired(current.locatorExpiresAt)
      : current.locatorExpiresAt !== undefined && !isLocatorExpired(current.locatorExpiresAt))
  ) {
    return ok({
      url: current.url,
      ...(current.referer !== undefined ? { referer: current.referer } : {}),
      ...(current.locatorExpiresAt !== undefined
        ? { locatorExpiresAt: current.locatorExpiresAt }
        : {}),
    });
  }

  const beforeCurrency = await providerCurrencySnapshot(db, binding.providerId);
  if (beforeCurrency === null || getBindingForChapterId(chapter.id) !== binding) {
    return err(
      createAppError({
        code: 'page.locator.stale',
        message: 'The page link is no longer authorized for this source.',
        retryable: false,
      }),
    );
  }

  const key = `${binding.providerId}\u0000${chapter.id}`;
  let inFlight = inFlightChapterLocatorRefreshes.get(key);
  if (inFlight === undefined) {
    inFlight = performProviderPagesRefresh({
      db,
      providerId: binding.providerId,
      chapter,
      binding,
      requestChapterId,
      pageReleaseId,
      providerMangaId,
      beforeCurrency,
    });
    inFlightChapterLocatorRefreshes.set(key, inFlight);
    void inFlight.finally(() => {
      if (inFlightChapterLocatorRefreshes.get(key) === inFlight) {
        inFlightChapterLocatorRefreshes.delete(key);
      }
    });
  }
  const refreshed = await inFlight;
  if (!refreshed.ok) return refreshed;
  const target = refreshed.value.find((page) => page.index === input.pageIndex);
  if (target === undefined) {
    return err(
      createAppError({
        code: 'page.locator.invalid',
        message: 'The refreshed page list does not contain this page.',
        retryable: false,
      }),
    );
  }
  return ok({
    url: target.image.url,
    ...(target.image.referer !== undefined ? { referer: target.image.referer } : {}),
    ...(target.image.locatorExpiresAt !== undefined
      ? { locatorExpiresAt: target.image.locatorExpiresAt }
      : {}),
  });
}
