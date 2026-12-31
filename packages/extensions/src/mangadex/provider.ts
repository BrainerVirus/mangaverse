import type {
  ProviderContext,
  ProviderContract,
  ProviderOperationName,
  ProviderSearchInput,
  ProviderSearchResult,
} from '@app/extensions-sdk/contract-types';
import type { RequestGate } from '@app/extensions-sdk/request-gate';
import { defineProvider } from '@app/extensions-sdk/define-provider';
import { redactUrlForErrorDetails } from '@app/extensions-sdk/errors';
import { createProviderRequestClient } from '@app/extensions-sdk/request-client';
import type {
  ContentRating,
  ContentSelection,
  ContentSelectionResolution,
  ProviderSettingsValues,
} from '@app/shared';
import { contentLanguageMatches, contentSelectionNoMatchError, createAppError } from '@app/shared';

import { MANGADEX_GENRES, MANGADEX_SECTION_DEFINITIONS } from './discover.js';
import { mangadexWireLanguages } from './language-aliases.js';
import { MANGADEX_MANIFEST } from './manifest.js';
import { toChapters, toDetails, toPages, toSearchItem } from './mapping.js';
import {
  parseAtHomeResponse,
  parseChapterNewsResponse,
  parseCollectionResponse,
  parseDetailResponse,
  parseFeedResponse,
  parseStatisticsResponse,
  type MdMangaEntity,
} from './schemas.js';

export const MANGADEX_API_BASE = 'https://api.mangadex.org';
/** MangaDex's reviewed Long Strip tag id, used by the curated webtoon rails. */
const MANGADEX_LONG_STRIP_TAG_ID = '3e2b8dae-350e-4ab8-a8ce-016e844b9f0d';
/** The declared Spanish language group (Spain + Latin America). */
const SPANISH_LANGUAGES: readonly string[] = ['es', 'es-419'];
/** The largest page MangaDex answers for a list. */
const MAX_LIST_LIMIT = 100;
const FEED_PAGE_LIMIT = 500;
/** Safety cap so a pathological feed cannot loop forever (20 × 500 = 10,000, matching MAX_RESULT_WINDOW). */
const FEED_MAX_PAGES = 20;
/** MangaDex refuses any `/manga` request whose `offset + limit` exceeds 10000. */
const MAX_RESULT_WINDOW = 10_000;
/** Trending means the most-followed titles created in the last month. */
const TRENDING_WINDOW_DAYS = 30;
/** MangaDex's approximate documented ceiling is 5 requests/second. */
const MANGADEX_MAX_REQUESTS_PER_SECOND = 5;

function isoDaysAgo(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - days);
  // Floor to UTC midnight so trending queries share the gateway cache instead of busting it every second.
  // MangaDex accepts `YYYY-MM-DDTHH:mm:ss`; milliseconds or a Z suffix are a 400.
  return `${date.toISOString().slice(0, 10)}T00:00:00`;
}

const DEFAULT_LANGUAGES: readonly string[] = ['en'];
/** MangaDex ratings requested unless the user opts into mature content. */
const DEFAULT_CONTENT_RATINGS: readonly string[] = ['safe', 'suggestive'];
const NSFW_CONTENT_RATINGS: readonly string[] = ['safe', 'suggestive', 'erotica', 'pornographic'];
const RATING_PARAM: Readonly<Record<ContentRating, string>> = {
  safe: 'safe',
  suggestive: 'suggestive',
  mature: 'erotica',
  explicit: 'pornographic',
  unknown: '',
};
/** Settings sort names the browse methods understand. */
function settingsOf(ctx: ProviderContext): ProviderSettingsValues {
  return ctx.settings ?? {};
}

function resolutionOf(ctx: ProviderContext): ContentSelectionResolution | undefined {
  return ctx.contentSelectionResolution;
}

function selectionOf(ctx: ProviderContext): ContentSelection | undefined {
  if (ctx.contentSelection !== undefined) return ctx.contentSelection;
  const resolution = resolutionOf(ctx);
  if (resolution !== undefined) {
    return resolution.languages === undefined
      ? { kind: 'all' }
      : { kind: 'only', tags: [...resolution.languages] };
  }
  const stored = settingsOf(ctx).contentSelection;
  // Inherit without a resolved app choice keeps the historical English feed for
  // direct provider calls; the live binding always supplies the resolution.
  if (stored === undefined || stored.kind === 'inherit') return undefined;
  return stored;
}

function refuseNoMatch(ctx: ProviderContext): void {
  const resolution = resolutionOf(ctx);
  if (resolution?.noMatch === true) {
    throw contentSelectionNoMatchError({
      providerId: ctx.providerId,
      available: resolution.available,
    });
  }
}

function feedLanguages(ctx: ProviderContext): readonly string[] | undefined {
  refuseNoMatch(ctx);
  const resolution = resolutionOf(ctx);
  if (resolution !== undefined) return resolution.languages;
  const selection = selectionOf(ctx);
  if (selection === undefined) return DEFAULT_LANGUAGES;
  // `all` asks the documented full feed: no language parameter at all (proposal §5).
  return selection.kind === 'all' ? undefined : selection.tags;
}

function searchLanguages(ctx: ProviderContext): readonly string[] | undefined {
  refuseNoMatch(ctx);
  const resolution = resolutionOf(ctx);
  if (resolution !== undefined) return resolution.languages;
  const selection = selectionOf(ctx);
  if (selection === undefined) return undefined;
  return selection.kind === 'all' ? undefined : selection.tags;
}

function contentRatings(settings: ProviderSettingsValues): readonly string[] {
  const filters = settings.contentRatingFilters ?? [];
  if (filters.length > 0) {
    const mapped = filters.map((rating) => RATING_PARAM[rating]).filter((value) => value !== '');
    return [...new Set(mapped)];
  }
  return settings.nsfwAllowed === true ? NSFW_CONTENT_RATINGS : DEFAULT_CONTENT_RATINGS;
}

/** Sort names the provider setting exposes, mapped to MangaDex's order parameter. */
const BROWSE_ORDER: Readonly<Record<string, string>> = {
  latest: 'order[latestUploadedChapter]',
  popular: 'order[followedCount]',
};

/** The user's default sort applies to search; browse sections keep their identity. */
function searchOrder(settings: ProviderSettingsValues): string | undefined {
  const sort = settings.defaultSort;
  return sort === undefined ? undefined : BROWSE_ORDER[sort];
}

/**
 * Whether another page of `limit` items exists after `offset`. Two independent
 * stops: the source's own `total`, and MangaDex's 10000-result window, so the
 * last page never asks for `offset + limit > 10000` and turns into an HTTP 400.
 */
function hasMorePages(
  total: number | undefined,
  offset: number,
  itemsLength: number,
  limit: number,
): boolean {
  if (itemsLength < limit) return false;
  const nextOffset = offset + limit;
  if (nextOffset + limit > MAX_RESULT_WINDOW) return false;
  return total === undefined ? true : nextOffset < total;
}

export interface CreateMangaDexProviderOptions {
  /** The injected transport: main-process IPC on desktop, the page's fetch on web. */
  readonly fetchImpl: typeof globalThis.fetch;
  /** The reviewed web gateway plan grants neither hasAvailableChapters nor status. */
  readonly gateway?: boolean;
  /** Per-provider rate gate shared across every contract this app resolves. */
  readonly gate?: RequestGate;
  readonly timeoutMs?: number;
  readonly apiBaseUrl?: string;
  /** Clock for at-home locator expiry; injectable for tests. */
  readonly now?: () => number;
  /** Conservative at-home locator TTL override, clamped by `toPages`. */
  readonly locatorTtlMs?: number;
}

export function createMangaDexProvider(options: CreateMangaDexProviderOptions): ProviderContract {
  const apiBase = options.apiBaseUrl ?? MANGADEX_API_BASE;
  const client = createProviderRequestClient({
    fetchImpl: options.fetchImpl,
    ...(options.gate !== undefined ? { gate: options.gate } : {}),
    defaultTimeoutMs: options.timeoutMs ?? 30_000,
  });

  const requestJson = async (
    ctx: ProviderContext,
    url: string,
    operation: ProviderOperationName,
  ): Promise<unknown> => {
    const response = await client.request({
      url,
      operation,
      ...(ctx.signal !== undefined ? { signal: ctx.signal } : {}),
      ...(ctx.timeoutMs !== undefined ? { timeoutMs: ctx.timeoutMs } : {}),
      ...(ctx.maxGateWaitMs !== undefined ? { maxGateWaitMs: ctx.maxGateWaitMs } : {}),
      ...(ctx.onAnswerAge !== undefined ? { onAnswerAge: ctx.onAnswerAge } : {}),
      maxRequestsPerSecond: MANGADEX_MAX_REQUESTS_PER_SECOND,
      ...(ctx.settings?.rateLimitOverrideRpm !== undefined
        ? { requestsPerMinute: ctx.settings.rateLimitOverrideRpm }
        : {}),
    });
    if (!response.ok) {
      throw response.error;
    }
    try {
      return JSON.parse(response.value.bodyText);
    } catch {
      throw createAppError({
        code: 'extensions.mangadex.payload_invalid',
        message: 'MangaDex response was not valid JSON.',
        details: { endpoint: redactUrlForErrorDetails(url) },
      });
    }
  };

  interface CollectionParamOverrides {
    /** Explicit languages for a curated section; absent uses the call selection. */
    readonly languages?: readonly string[];
    /** Tags the section requires in addition to the user's included tags. */
    readonly requiredTags?: readonly string[];
  }

  const collectionParams = (
    input: Pick<ProviderSearchInput, 'page' | 'limit'>,
    ctx: ProviderContext,
    overrides: CollectionParamOverrides = {},
  ): URLSearchParams => {
    const settings = settingsOf(ctx);
    const limit = Math.min(Math.max(input.limit ?? 24, 1), 100);
    const page = Math.max(input.page ?? 1, 1);
    const params = new URLSearchParams();
    if (!options.gateway) params.set('hasAvailableChapters', 'true');
    params.append('includes[]', 'cover_art');
    for (const rating of contentRatings(settings)) {
      params.append('contentRating[]', rating);
    }
    // Only a resolved explicit list narrows collections; `all` keeps every
    // language so search and browse do not silently lose catalog entries.
    const languages = overrides.languages ?? searchLanguages(ctx);
    for (const language of mangadexWireLanguages(languages)) {
      params.append('availableTranslatedLanguage[]', language);
    }
    const includedTags = new Set([
      ...(settings.includedTags ?? []),
      ...(overrides.requiredTags ?? []),
    ]);
    for (const tag of includedTags) {
      params.append('includedTags[]', tag);
    }
    for (const tag of settings.excludedTags ?? []) {
      params.append('excludedTags[]', tag);
    }
    params.set('limit', String(limit));
    params.set('offset', String((page - 1) * limit));
    return params;
  };

  const requestCollection = async (
    ctx: ProviderContext,
    params: URLSearchParams,
    keep: (entity: MdMangaEntity) => boolean = () => true,
  ): Promise<ProviderSearchResult> => {
    const url = `${apiBase}/manga?${params.toString()}`;
    const collection = parseCollectionResponse(await requestJson(ctx, url, 'search'), '/manga');
    const offset = Number(params.get('offset') ?? '0');
    const languages = params.getAll('availableTranslatedLanguage[]');
    const items = collection.entities.filter(keep).map((entity) => toSearchItem(entity, languages));
    return {
      items,
      hasMore: hasMorePages(
        collection.total,
        offset,
        collection.entities.length,
        Number(params.get('limit')),
      ),
    };
  };

  const searchCollection = async (
    ctx: ProviderContext,
    input: ProviderSearchInput,
  ): Promise<ProviderSearchResult> => {
    const params = collectionParams(input, ctx);
    const trimmed = input.query.trim();
    if (trimmed.length > 0) {
      params.set('title', trimmed);
    }
    const order = searchOrder(settingsOf(ctx));
    if (order !== undefined) {
      params.set(order, 'desc');
    }
    return requestCollection(ctx, params);
  };

  const browseOrdered = async (
    ctx: ProviderContext,
    page: number | undefined,
    order: string,
    limit: number | undefined,
    extraParams?: Readonly<Record<string, string>>,
  ): Promise<ProviderSearchResult> => {
    const params = collectionParams(
      {
        ...(page !== undefined ? { page } : {}),
        ...(limit !== undefined ? { limit } : {}),
      },
      ctx,
    );
    for (const [name, value] of Object.entries(extraParams ?? {})) params.set(name, value);
    params.set(order, 'desc');
    return requestCollection(ctx, params);
  };

  /**
   * Spanish curation keeps the rail's language group (or the Spanish subset of
   * an explicit selection) and requires the Long Strip tag. With no explicit
   * Spanish in the selection there is nothing to show, so no request is made.
   */
  const curatedWebtoonBrowse = async (
    ctx: ProviderContext,
    input: { readonly page?: number; readonly limit?: number },
    order: string,
  ): Promise<ProviderSearchResult> => {
    const selected = searchLanguages(ctx);
    const spanish =
      selected === undefined
        ? SPANISH_LANGUAGES
        : selected.filter((tag) => contentLanguageMatches('es', tag));
    if (spanish.length === 0) return { items: [], hasMore: false };
    const params = collectionParams(input, ctx, {
      languages: spanish,
      requiredTags: [MANGADEX_LONG_STRIP_TAG_ID],
    });
    params.set(order, 'desc');
    return requestCollection(ctx, params);
  };

  /**
   * The web gateway's reviewed plan has no `status` filter, so there a full page of the most
   * followed titles is read and only the finished ones are kept: about a fifth of them.
   */
  const browseFinished = async (
    ctx: ProviderContext,
    input: { readonly page?: number; readonly limit?: number },
  ): Promise<ProviderSearchResult> => {
    const params = collectionParams(
      options.gateway === true ? { ...input, limit: MAX_LIST_LIMIT } : input,
      ctx,
    );
    params.set('order[followedCount]', 'desc');
    if (options.gateway !== true) params.append('status[]', 'completed');
    return requestCollection(ctx, params, (entity) => entity.attributes.status === 'completed');
  };

  const fetchChapterFeed = async (ctx: ProviderContext, providerMangaId: string) => {
    const chapters = [];
    const languages = mangadexWireLanguages(feedLanguages(ctx));
    for (let page = 0; page < FEED_MAX_PAGES; page += 1) {
      const params = new URLSearchParams();
      params.set('limit', String(FEED_PAGE_LIMIT));
      params.set('offset', String(page * FEED_PAGE_LIMIT));
      params.set('order[chapter]', 'asc');
      for (const language of languages) {
        params.append('translatedLanguage[]', language);
      }
      const url = `${apiBase}/manga/${providerMangaId}/feed?${params.toString()}`;
      const feed = parseFeedResponse(await requestJson(ctx, url, 'chapters'), '/manga/{id}/feed');
      chapters.push(...feed.chapters);
      if (feed.chapters.length < FEED_PAGE_LIMIT) break;
    }
    return toChapters(chapters);
  };

  const provider: ProviderContract = {
    manifest: MANGADEX_MANIFEST,
    discoverSections: MANGADEX_SECTION_DEFINITIONS,
    discoverGenres: MANGADEX_GENRES,
    search: (ctx, input) => searchCollection(ctx, input),
    browseLatest: (ctx, input) =>
      browseOrdered(ctx, input.page, 'order[latestUploadedChapter]', input.limit),
    browseTrending: (ctx, input) =>
      browseOrdered(ctx, input.page, 'order[followedCount]', input.limit, {
        createdAtSince: isoDaysAgo(TRENDING_WINDOW_DAYS),
      }),
    browsePopular: (ctx, input) =>
      browseOrdered(ctx, input.page, 'order[followedCount]', input.limit),
    browseRecent: (ctx, input) => browseOrdered(ctx, input.page, 'order[createdAt]', input.limit),
    browseTopRated: (ctx, input) => browseOrdered(ctx, input.page, 'order[rating]', input.limit),
    browseSpanishWebtoons: (ctx, input) => curatedWebtoonBrowse(ctx, input, 'order[followedCount]'),
    browseNewSpanishWebtoons: (ctx, input) => curatedWebtoonBrowse(ctx, input, 'order[createdAt]'),
    browseFinished,
    browseGenre: async (ctx, input) => {
      const tagId = input.tagId ?? input.genre;
      const params = collectionParams(input, ctx, {
        requiredTags: tagId === undefined ? [] : [tagId],
      });
      params.set('order[followedCount]', 'desc');
      return requestCollection(ctx, params);
    },
    getChapterNews: async (ctx) => {
      const params = new URLSearchParams();
      params.set('limit', String(MAX_LIST_LIMIT));
      params.set('order[readableAt]', 'desc');
      for (const rating of contentRatings(settingsOf(ctx)))
        params.append('contentRating[]', rating);
      const url = `${apiBase}/chapter?${params.toString()}`;
      // Every language, like the "latest" list it sits on: that list is ordered by the newest
      // upload in any language, and a filter here would leave its first titles without a chapter.
      return parseChapterNewsResponse(await requestJson(ctx, url, 'search'), '/chapter');
    },
    getCommunityNumbers: async (ctx, mangaIds) => {
      const params = new URLSearchParams();
      // Sorted, so the same page asks the same URL and a cache on the way can answer it.
      for (const id of [...new Set<string>(mangaIds.map(String))].sort())
        params.append('manga[]', id);
      const url = `${apiBase}/statistics/manga?${params.toString()}`;
      return parseStatisticsResponse(await requestJson(ctx, url, 'search'), '/statistics/manga');
    },
    getDetails: async (ctx, mangaId) => {
      const params = new URLSearchParams();
      params.append('includes[]', 'cover_art');
      params.append('includes[]', 'author');
      params.append('includes[]', 'artist');
      const url = `${apiBase}/manga/${String(mangaId)}?${params.toString()}`;
      const selection = selectionOf(ctx);
      return toDetails(
        parseDetailResponse(await requestJson(ctx, url, 'detail'), '/manga/{id}'),
        mangadexWireLanguages(selection?.kind === 'only' ? selection.tags : undefined),
      );
    },
    getChapters: (ctx, mangaId) => fetchChapterFeed(ctx, String(mangaId)),
    getPages: async (ctx, _mangaId, chapterId) => {
      const url = `${apiBase}/at-home/server/${chapterId}`;
      const atHome = parseAtHomeResponse(
        await requestJson(ctx, url, 'pages'),
        '/at-home/server/{id}',
      );
      return toPages(atHome, 'data-saver', {
        nowMs: (options.now ?? Date.now)(),
        ...(options.locatorTtlMs !== undefined ? { locatorTtlMs: options.locatorTtlMs } : {}),
      });
    },
  };

  return defineProvider(provider);
}
