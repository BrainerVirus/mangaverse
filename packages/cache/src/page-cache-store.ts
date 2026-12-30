import type { AppDrizzleDb } from '@app/db';
import {
  deleteCacheEntries,
  getCacheEntryById,
  getChapterPageLocator,
  listCacheEntriesByKind,
  listCacheEntriesForManga,
  upsertCacheEntry,
  type CacheEntryRecord,
} from '@app/db';
import type { PlatformAdapter } from '@app/platform';
import {
  clampDisplayMaxEdge,
  DISPLAY_DOWNSCALE_QUERY,
  isLocatorExpired,
  toChapterId,
  type AppError,
  type ChapterId,
  type ImageDecodeCapabilities,
  type MangaId,
  type ProviderId,
} from '@app/shared';

import {
  buildPageBlobKey,
  buildPageCacheEntryId,
  CACHE_RETENTION_DOWNLOAD,
  CACHE_RETENTION_READ,
  PAGE_CACHE_KIND,
  type CacheRetention,
} from './constants.js';
import { isBlobWriteInFlight, withBlobWrite } from './blob-writes.js';
import { scheduleByteFetch, type ByteFetchPriority } from './byte-fetch-scheduler.js';
import { deleteBlobKeys } from './blob-deletes.js';
import { downscaleForDisplay } from './display-downscale.js';
import { isPlaceholderImage, PLACEHOLDER_IMAGE_FAILURE } from './placeholder-images.js';
import { touchCacheEntryThrottled } from './touch-throttle.js';
import {
  gateCachedImageBytes,
  gateCachedImageMetadata,
  imageCacheFailureFromError,
  imageCacheFailureFromGateError,
  imageDecodeCapabilities,
  type PageCacheFailure,
  type PageCacheFailureCode,
} from './image-codec.js';
import type { PageLocatorRefreshHandler } from './page-locator-refresh.js';

export type { PageCacheFailure, PageCacheFailureCode };

export type PrefetchPageOutcome =
  | { readonly status: 'cached'; readonly byteSize: number }
  | { readonly status: 'fetched'; readonly byteSize: number }
  | { readonly status: 'failed'; readonly failure: PageCacheFailure };

export type PageCacheLookupOutcome =
  | { readonly kind: 'resolved'; readonly result: PageCacheStoreResult }
  | { readonly kind: 'miss' }
  | { readonly kind: 'failed'; readonly failure: PageCacheFailure };

function failureFromError(
  error: AppError | undefined,
  fallback: 'network' | 'storage',
): PageCacheFailure {
  return imageCacheFailureFromError(error, fallback);
}

export interface PageCacheLookupInput {
  readonly db: AppDrizzleDb;
  readonly adapter: PlatformAdapter;
  readonly providerId: ProviderId | string;
  readonly mangaId: MangaId | string;
  readonly chapterId: ChapterId | string;
  readonly pageIndex: number;
  readonly remoteUrl: string;
  /**
   * Host-derived Referer beside the remote URL for callers with no persisted
   * chapter page row (headless/tests). The DB row's referer wins when present.
   */
  readonly referer?: string | undefined;
  /**
   * Explicit locator expiry fallback when no persisted chapter page row carries
   * one (tests/headless callers). The DB row's expiry wins when present.
   */
  readonly locatorExpiresAt?: string | undefined;
  /**
   * Reader-session bounded refresh handler. When a persisted locator's typed
   * expiry has been reached, this is called once per page per session; cached
   * bytes never reach this path.
   */
  readonly refreshPageLocator?: PageLocatorRefreshHandler | undefined;
  /**
   * Display only: a page whose decoded long edge exceeds this many pixels is shown
   * from a smaller copy. The stored blob is never rewritten; absent shows the original.
   */
  readonly maxDisplayEdge?: number | undefined;
  /** Explicit runtime decode profile (tests/host); production probes once. */
  readonly imageCapabilities?: ImageDecodeCapabilities | undefined;
}

export interface PageCacheStoreResult {
  readonly objectUrl: string;
  readonly fromCache: boolean;
  /** Size of the stored page blob in bytes. */
  readonly byteSize: number;
}

interface PageFetchOptions {
  readonly priority: ByteFetchPriority;
  readonly signal?: AbortSignal;
}

interface SharedPageFetch<T> {
  readonly priority: ByteFetchPriority;
  /** Aborted by the caller that started it, or by a visible page that takes it over. */
  readonly controller: AbortController;
  readonly promise: Promise<T>;
}

const inFlightPageFetches = new Map<string, SharedPageFetch<RemotePageResult>>();

/** In-flight main-side stores; they return a URL and size, never bytes. */
const inFlightPageStores = new Map<string, SharedPageFetch<MainStoreResult>>();

/**
 * One request per page, however many ask for it. A page that comes on screen takes over its own
 * background download: one still in line gives its place up and starts again at the front, and one
 * already running is waited for. So a visible page never waits in the background line, and is never
 * cancelled by the page turn that cancels the background work around it.
 */
async function sharePageFetch<T extends { readonly kind: string }>(
  inFlight: Map<string, SharedPageFetch<T>>,
  key: string,
  options: PageFetchOptions,
  start: (options: PageFetchOptions) => Promise<T>,
): Promise<T> {
  const running = inFlight.get(key);
  const joins =
    running !== undefined &&
    (running.priority === 'foreground' || options.priority === 'background');
  const entry = joins ? running : startPageFetch(inFlight, key, options, start, running);
  const result = await entry.promise;
  // Cancelled for a reason that is not this caller's: join whoever took over, or ask again.
  const cancelledByAnother =
    result.kind === 'failed' && entry.controller.signal.aborted && options.signal?.aborted !== true;
  return cancelledByAnother ? sharePageFetch(inFlight, key, options, start) : result;
}

function startPageFetch<T extends { readonly kind: string }>(
  inFlight: Map<string, SharedPageFetch<T>>,
  key: string,
  { priority, signal }: PageFetchOptions,
  start: (options: PageFetchOptions) => Promise<T>,
  takenOver: SharedPageFetch<T> | undefined,
): SharedPageFetch<T> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal?.aborted === true) cancel();
  else signal?.addEventListener('abort', cancel, { once: true });
  const run = () => start({ priority, signal: controller.signal });
  takenOver?.controller.abort();
  const settled =
    takenOver === undefined
      ? run()
      : takenOver.promise.then((result) => (result.kind === 'failed' ? run() : result), run);
  const entry: SharedPageFetch<T> = {
    priority,
    controller,
    promise: settled.finally(() => {
      signal?.removeEventListener('abort', cancel);
      if (inFlight.get(key) === entry) inFlight.delete(key);
    }),
  };
  inFlight.set(key, entry);
  return entry;
}

type MainStoreResult =
  | { readonly kind: 'unsupported' }
  | { readonly kind: 'stored'; readonly objectUrl: string; readonly byteSize: number }
  | { readonly kind: 'failed'; readonly failure: PageCacheFailure };

type RemotePageResult =
  | { readonly kind: 'fetched'; readonly data: ArrayBuffer; readonly mimeType: string }
  | { readonly kind: 'failed'; readonly failure: PageCacheFailure };

function pageBlobKey(input: PageCacheLookupInput): string {
  return buildPageBlobKey(
    String(input.providerId),
    String(input.mangaId),
    String(input.chapterId),
    input.pageIndex,
  );
}

async function createObjectUrlFromBlob(
  adapter: PlatformAdapter,
  data: ArrayBuffer,
  mimeType: string,
  maxDisplayEdge?: number,
): Promise<string | undefined> {
  const display = await displayCopy(data, mimeType, maxDisplayEdge);
  const result = await adapter.blobStorage.createObjectUrl(
    display?.data ?? data,
    display?.mimeType ?? mimeType,
  );
  return result.ok ? result.value : undefined;
}

/**
 * The downscaled bytes the URL serves instead of the stored ones, or `undefined`
 * to serve the stored bytes (no cap, a page that fits, or a failed resize).
 */
async function displayCopy(
  data: ArrayBuffer,
  mimeType: string,
  maxDisplayEdge: number | undefined,
): Promise<{ readonly data: ArrayBuffer; readonly mimeType: string } | undefined> {
  if (maxDisplayEdge === undefined) return undefined;
  const smaller = await downscaleForDisplay(data, mimeType, maxDisplayEdge);
  if (smaller === undefined) return undefined;
  const bytes = await smaller.arrayBuffer().catch(() => undefined);
  return bytes === undefined ? undefined : { data: bytes, mimeType: smaller.type || mimeType };
}

/**
 * A store URL (desktop `page://`) that asks the store for a display copy at the cap:
 * the renderer never holds those bytes, so main resizes them. Main clamps the cap and
 * serves the original when it cannot resize; without a cap the URL is unchanged.
 */
function withDisplayCap(url: string, maxDisplayEdge: number | undefined): string {
  if (maxDisplayEdge === undefined || !URL.canParse(url)) return url;
  const capped = new URL(url);
  capped.search = `?${DISPLAY_DOWNSCALE_QUERY}=${String(clampDisplayMaxEdge(maxDisplayEdge))}`;
  return capped.toString();
}

type StoredPageUrl =
  | { readonly kind: 'none' }
  | { readonly kind: 'missing' }
  | { readonly kind: 'resolved'; readonly url: string }
  | { readonly kind: 'refused'; readonly failure: PageCacheFailure };

/**
 * The store's own URL for a page, when it serves pages by URL (desktop: `page://`).
 * `none` means this store has none, so the caller reads the bytes and makes an object
 * URL. A typed main-side gate refusal (legacy row with lying metadata or unsupported
 * bytes) is preserved rather than swallowed into a byte fallback.
 */
async function resolveStoredPageUrl(
  adapter: PlatformAdapter,
  blobKey: string,
): Promise<StoredPageUrl> {
  if (adapter.blobStorage.resolveUrl === undefined) return { kind: 'none' };
  const result = await adapter.blobStorage.resolveUrl(blobKey);
  if (!result.ok) {
    const refusal = imageCacheFailureFromGateError(result.error);
    return refusal === undefined ? { kind: 'none' } : { kind: 'refused', failure: refusal };
  }
  return result.value === undefined ? { kind: 'missing' } : { kind: 'resolved', url: result.value };
}

/**
 * The page on screen waits out a short refusal behind its placeholder and then loads. Prefetch
 * and downloads get the refusal back at once, because they stop their whole run on it.
 */
const VISIBLE_PAGE_PARK_WAIT_MS = 10_000;

function visiblePageWait(priority: ByteFetchPriority): {
  readonly maxParkWaitMs?: number;
  readonly newestFirst?: boolean;
} {
  // After a fast scroll the pages asked for last are the ones on screen.
  return priority === 'foreground'
    ? { maxParkWaitMs: VISIBLE_PAGE_PARK_WAIT_MS, newestFirst: true }
    : {};
}

/**
 * Desktop path: main fetches the image under the provider's allowlist and writes it
 * to the page store, so no page bytes enter this process. `unsupported` means the
 * adapter has no main store and the caller should fall back to fetching bytes.
 */
async function storeRemotePageInMain(
  input: PageCacheLookupInput & { readonly retention?: CacheRetention },
  options: PageFetchOptions,
): Promise<MainStoreResult> {
  const store = input.adapter.providerNetwork.fetchAndStore;
  if (store === undefined) return { kind: 'unsupported' };
  return sharePageFetch(inFlightPageStores, pageBlobKey(input), options, (shared) =>
    runPageStore(input, store, shared),
  );
}

async function runPageStore(
  input: PageCacheLookupInput & { readonly retention?: CacheRetention },
  store: NonNullable<PlatformAdapter['providerNetwork']['fetchAndStore']>,
  options: PageFetchOptions,
): Promise<MainStoreResult> {
  const providerId = String(input.providerId);
  const mangaId = String(input.mangaId);
  const chapterId = String(input.chapterId);
  const blobKey = pageBlobKey(input);
  const entryId = buildPageCacheEntryId(providerId, mangaId, chapterId, input.pageIndex);
  // Main writes the file, so the guard must start before that call: a sweep in the window
  // between the file landing and the row upsert would see a row-less, not-in-flight blob
  // and reclaim it. Holding the key from before the request through the upsert closes it.
  return withBlobWrite(blobKey, async (): Promise<MainStoreResult> => {
    const result = await scheduleByteFetch({
      url: input.remoteUrl,
      priority: options.priority,
      ...visiblePageWait(options.priority),
      ...(options.signal !== undefined ? { signal: options.signal } : {}),
      run: () =>
        store({
          providerId,
          url: input.remoteUrl,
          key: blobKey,
          ...(input.referer !== undefined ? { referer: input.referer } : {}),
        }),
    });
    if (!result.ok) {
      return { kind: 'failed', failure: failureFromError(result.error, 'storage') };
    }
    if (result.value === undefined) {
      return {
        kind: 'failed',
        failure: { code: 'storage', message: 'Main did not return a stored page.' },
      };
    }
    const stored = result.value;
    await upsertCacheEntry(input.db, {
      id: entryId,
      providerId,
      mangaId,
      chapterId,
      cacheKind: PAGE_CACHE_KIND,
      sourceUrl: input.remoteUrl,
      mimeType: stored.mimeType,
      byteSize: stored.byteSize,
      blobKey,
      metadata: {
        pageIndex: input.pageIndex,
        retention: input.retention ?? 'normal',
      },
    });
    return { kind: 'stored', objectUrl: stored.url, byteSize: stored.byteSize };
  });
}

type ResolvedRemoteLocator =
  | {
      readonly kind: 'ok';
      readonly url: string;
      readonly locatorExpiresAt?: string;
      readonly referer?: string;
    }
  | { readonly kind: 'failed'; readonly failure: PageCacheFailure };

/**
 * Resolves the volatile remote locator before a live fetch. The persisted
 * chapter page row keyed by stable page identity (chapter + index) is the
 * source of truth; the caller's URL is the fallback for headless callers with
 * no chapter row. A typed expiry that has been reached triggers the session's
 * single bounded refresh, and a refresh failure surfaces as the same typed
 * page-failure state as a remote fetch (never a format failure, never a loop).
 * Cached bytes never call this path.
 */
async function resolveRemotePageLocator(
  input: PageCacheLookupInput,
): Promise<ResolvedRemoteLocator> {
  const stored = await getChapterPageLocator(
    input.db,
    toChapterId(String(input.chapterId)),
    input.pageIndex,
  );
  const url = stored?.url ?? input.remoteUrl;
  const expiresAt = stored?.locatorExpiresAt ?? input.locatorExpiresAt;
  const referer = stored?.referer ?? input.referer;
  const withExpiry = (
    nextUrl: string,
    nextExpiry: string | undefined,
    nextReferer: string | undefined,
  ) => ({
    kind: 'ok' as const,
    url: nextUrl,
    ...(nextExpiry !== undefined ? { locatorExpiresAt: nextExpiry } : {}),
    ...(nextReferer !== undefined ? { referer: nextReferer } : {}),
  });
  if (!isLocatorExpired(expiresAt)) return withExpiry(url, expiresAt, referer);
  const refresh = input.refreshPageLocator;
  // No reader-session handler (for example a background download): try the
  // stale locator once, never infer expiry from a 403/404 and never loop.
  if (refresh === undefined) return withExpiry(url, expiresAt, referer);
  const refreshed = await refresh({
    providerId: String(input.providerId),
    mangaId: String(input.mangaId),
    chapterId: String(input.chapterId),
    pageIndex: input.pageIndex,
    staleUrl: url,
  });
  if (!refreshed.ok) {
    return { kind: 'failed', failure: failureFromError(refreshed.error, 'network') };
  }
  return withExpiry(
    refreshed.value.url,
    refreshed.value.locatorExpiresAt,
    refreshed.value.referer ?? referer,
  );
}

async function fetchRemotePage(
  adapter: PlatformAdapter,
  providerId: string,
  remoteUrl: string,
  options: PageFetchOptions,
  referer: string | undefined,
): Promise<RemotePageResult> {
  // Web has no main process; refuse an undeclared host before the bytes leave
  // the page. Desktop leaves `isAllowedHost` absent because main enforces it.
  if (
    adapter.providerNetwork.isAllowedHost !== undefined &&
    !adapter.providerNetwork.isAllowedHost(providerId, remoteUrl)
  ) {
    return {
      kind: 'failed',
      failure: { code: 'network', message: 'This page host is not allowed by the provider.' },
    };
  }
  // Web checks the redirect's final URL against the provider allowlist before
  // returning bytes; desktop leaves that to main.
  const result = await scheduleByteFetch({
    url: remoteUrl,
    priority: options.priority,
    ...visiblePageWait(options.priority),
    ...(options.signal !== undefined ? { signal: options.signal } : {}),
    run: () =>
      adapter.network.fetchBytes(remoteUrl, {
        providerId,
        ...(referer !== undefined ? { referer } : {}),
        operation: 'page',
      }),
  });
  if (!result.ok) {
    return { kind: 'failed', failure: failureFromError(result.error, 'network') };
  }
  if (result.value === undefined) {
    return { kind: 'failed', failure: failureFromError(undefined, 'network') };
  }
  return { kind: 'fetched', data: result.value.data, mimeType: result.value.mimeType };
}

/**
 * Shared byte fetch for a page. Prefetch and the visible page component can ask
 * for the same page; awaiting one promise keeps that from becoming two network
 * requests. Each caller still owns its own object URL.
 */
function fetchPageBytes(
  input: PageCacheLookupInput,
  options: PageFetchOptions,
): Promise<RemotePageResult> {
  return sharePageFetch(inFlightPageFetches, pageBlobKey(input), options, (shared) =>
    fetchRemotePage(
      input.adapter,
      String(input.providerId),
      input.remoteUrl,
      shared,
      input.referer,
    ),
  );
}

export async function getCachedPageObjectUrlOutcome(
  input: PageCacheLookupInput,
): Promise<PageCacheLookupOutcome> {
  const providerId = String(input.providerId);
  const mangaId = String(input.mangaId);
  const chapterId = String(input.chapterId);
  const entryId = buildPageCacheEntryId(providerId, mangaId, chapterId, input.pageIndex);
  const entry = await getCacheEntryById(input.db, entryId);

  if (entry?.blobKey === undefined) {
    return { kind: 'miss' };
  }

  const capabilities = await imageDecodeCapabilities(input.imageCapabilities);
  const metadataFailure = gateCachedImageMetadata(entry.mimeType, capabilities);
  if (metadataFailure !== undefined) {
    return { kind: 'failed', failure: metadataFailure };
  }

  const storedUrl = await resolveStoredPageUrl(input.adapter, entry.blobKey);
  if (storedUrl.kind === 'refused') {
    return { kind: 'failed', failure: storedUrl.failure };
  }
  if (storedUrl.kind === 'missing') {
    return { kind: 'miss' };
  }
  if (storedUrl.kind === 'resolved') {
    await touchCacheEntryThrottled(input.db, entry.id);
    return {
      kind: 'resolved',
      result: {
        objectUrl: withDisplayCap(storedUrl.url, input.maxDisplayEdge),
        fromCache: true,
        byteSize: entry.byteSize,
      },
    };
  }

  const blobResult = await input.adapter.blobStorage.get(entry.blobKey);
  if (!blobResult.ok || blobResult.value === undefined) {
    return { kind: 'miss' };
  }
  // Stored before this check existed: fetch the real page over it.
  if (await isPlaceholderImage(blobResult.value.data)) return { kind: 'miss' };

  const gated = gateCachedImageBytes(
    blobResult.value.data,
    blobResult.value.mimeType,
    capabilities,
  );
  if (!gated.ok) {
    return { kind: 'failed', failure: gated.failure };
  }

  const objectUrl = await createObjectUrlFromBlob(
    input.adapter,
    blobResult.value.data,
    gated.mimeType,
    input.maxDisplayEdge,
  );
  if (objectUrl === undefined) {
    return { kind: 'miss' };
  }

  await touchCacheEntryThrottled(input.db, entry.id);
  return {
    kind: 'resolved',
    result: { objectUrl, fromCache: true, byteSize: blobResult.value.data.byteLength },
  };
}

export async function getCachedPageObjectUrl(
  input: PageCacheLookupInput,
): Promise<PageCacheStoreResult | undefined> {
  const outcome = await getCachedPageObjectUrlOutcome(input);
  return outcome.kind === 'resolved' ? outcome.result : undefined;
}

type PageStoreWrite =
  | { readonly kind: 'stored'; readonly byteSize: number; readonly mimeType: string }
  | { readonly kind: 'failed'; readonly failure: PageCacheFailure };

interface PageBytes {
  readonly data: ArrayBuffer;
  readonly mimeType: string;
}

/** The page's real image type, or why this device cannot show these bytes. */
async function gatePageBytes(
  input: PageCacheLookupInput,
  page: PageBytes,
): Promise<
  | { readonly ok: true; readonly mimeType: string }
  | { readonly ok: false; readonly failure: PageCacheFailure }
> {
  if (await isPlaceholderImage(page.data)) return { ok: false, failure: PLACEHOLDER_IMAGE_FAILURE };
  const capabilities = await imageDecodeCapabilities(input.imageCapabilities);
  return gateCachedImageBytes(page.data, page.mimeType, capabilities);
}

async function savePageBlob(
  input: PageCacheLookupInput & { readonly retention?: CacheRetention },
  { data, mimeType }: PageBytes,
): Promise<PageStoreWrite> {
  const providerId = String(input.providerId);
  const mangaId = String(input.mangaId);
  const chapterId = String(input.chapterId);
  const blobKey = pageBlobKey(input);
  return withBlobWrite(blobKey, async (): Promise<PageStoreWrite> => {
    const putResult = await input.adapter.blobStorage.put(blobKey, data, mimeType);
    if (!putResult.ok) {
      return { kind: 'failed', failure: failureFromError(putResult.error, 'storage') };
    }

    await upsertCacheEntry(input.db, {
      id: buildPageCacheEntryId(providerId, mangaId, chapterId, input.pageIndex),
      providerId,
      mangaId,
      chapterId,
      cacheKind: PAGE_CACHE_KIND,
      sourceUrl: input.remoteUrl,
      mimeType,
      byteSize: data.byteLength,
      blobKey,
      metadata: {
        pageIndex: input.pageIndex,
        retention: input.retention ?? 'normal',
      },
    });
    return { kind: 'stored', byteSize: data.byteLength, mimeType };
  });
}

async function storePageBlob(
  input: PageCacheLookupInput & PageBytes & { readonly retention?: CacheRetention },
): Promise<PageStoreWrite> {
  const gated = await gatePageBytes(input, input);
  return gated.ok
    ? savePageBlob(input, { data: input.data, mimeType: gated.mimeType })
    : { kind: 'failed', failure: gated.failure };
}

export async function storePageInCache(
  input: PageCacheLookupInput & {
    readonly data: ArrayBuffer;
    readonly mimeType: string;
    readonly retention?: CacheRetention;
  },
): Promise<PageCacheStoreResult | undefined> {
  const write = await storePageBlob(input);
  if (write.kind === 'failed') {
    return undefined;
  }
  const byteSize = write.byteSize;

  const blobKey = buildPageBlobKey(
    String(input.providerId),
    String(input.mangaId),
    String(input.chapterId),
    input.pageIndex,
  );
  const storedUrl = await resolveStoredPageUrl(input.adapter, blobKey);
  if (storedUrl.kind === 'refused' || storedUrl.kind === 'missing') {
    return undefined;
  }
  if (storedUrl.kind === 'resolved') {
    return {
      objectUrl: withDisplayCap(storedUrl.url, input.maxDisplayEdge),
      fromCache: false,
      byteSize,
    };
  }

  const objectUrl = await createObjectUrlFromBlob(
    input.adapter,
    input.data,
    write.mimeType,
    input.maxDisplayEdge,
  );
  if (objectUrl === undefined) {
    return undefined;
  }

  return { objectUrl, fromCache: false, byteSize };
}

/**
 * Ensures a page is in the blob cache without creating an object URL. Prefetch
 * has no component to own and revoke a URL, so it only writes bytes + metadata;
 * the visible page component resolves its own URL when it mounts.
 */
async function prefetchPageToCache(
  input: PageCacheLookupInput & {
    readonly retention?: CacheRetention;
    /** Downloads set this: an existing row whose blob is gone is fetched again. */
    readonly verifyCached?: boolean;
    readonly keepStarted?: boolean;
  },
  signal?: AbortSignal,
): Promise<PrefetchPageOutcome> {
  const dropped = () => signal?.aborted === true && input.keepStarted !== true;
  const providerId = String(input.providerId);
  const mangaId = String(input.mangaId);
  const chapterId = String(input.chapterId);
  const entryId = buildPageCacheEntryId(providerId, mangaId, chapterId, input.pageIndex);
  await pageSaves.get(pageBlobKey(input));
  const [entry, capabilities] = await Promise.all([
    getCacheEntryById(input.db, entryId),
    imageDecodeCapabilities(input.imageCapabilities),
  ]);
  if (entry?.blobKey !== undefined) {
    // A legacy row with unsupported/lying metadata must not stay "cached": fall
    // through and re-fetch through the admission gate, which either replaces it
    // with supported bytes or returns the typed refusal.
    const metadataFailure = gateCachedImageMetadata(entry.mimeType, capabilities);
    if (metadataFailure === undefined) {
      const stillDisplayable =
        input.verifyCached !== true ||
        (await cachedBlobDisplayable(input.adapter, entry.blobKey, entry.mimeType, capabilities));
      if (stillDisplayable) return { status: 'cached', byteSize: entry.byteSize };
    }
  }

  const locator = await resolveRemotePageLocator(input);
  if (locator.kind === 'failed') {
    return { status: 'failed', failure: locator.failure };
  }
  const remoteInput: PageCacheLookupInput = {
    ...input,
    remoteUrl: locator.url,
    ...(locator.locatorExpiresAt !== undefined
      ? { locatorExpiresAt: locator.locatorExpiresAt }
      : {}),
    ...(locator.referer !== undefined ? { referer: locator.referer } : {}),
  };

  if (input.adapter.providerNetwork.fetchAndStore !== undefined) {
    const stored = await storeRemotePageInMain(remoteInput, {
      priority: 'background',
      ...(signal !== undefined ? { signal } : {}),
    });
    if (dropped()) {
      return {
        status: 'failed',
        failure: { code: 'unknown', message: 'The download was cancelled.' },
      };
    }
    if (stored.kind === 'unsupported') {
      return {
        status: 'failed',
        failure: { code: 'storage', message: 'The page store is unavailable.' },
      };
    }
    return stored.kind === 'stored'
      ? { status: 'fetched', byteSize: stored.byteSize }
      : { status: 'failed', failure: stored.failure };
  }

  const remote = await fetchPageBytes(remoteInput, {
    priority: 'background',
    ...(signal !== undefined ? { signal } : {}),
  });
  if (dropped()) {
    return {
      status: 'failed',
      failure: { code: 'unknown', message: 'The download was cancelled.' },
    };
  }
  if (remote.kind === 'failed') {
    return { status: 'failed', failure: remote.failure };
  }

  const write = await trackPageSave(
    pageBlobKey(input),
    storePageBlob({ ...remoteInput, data: remote.data, mimeType: remote.mimeType }),
  );
  return write.kind === 'failed'
    ? { status: 'failed', failure: write.failure }
    : { status: 'fetched', byteSize: write.byteSize };
}

/** In-flight remote resolves by page identity and display cap (bytes already cached never enter). */
const inFlightPageResolutions = new Map<string, Promise<PageCacheLookupOutcome>>();

async function resolvePageObjectUrlUncached(
  input: PageCacheLookupInput & {
    readonly retention?: CacheRetention;
    readonly refresh?: boolean;
  },
): Promise<PageCacheLookupOutcome> {
  const locator = await resolveRemotePageLocator(input);
  if (locator.kind === 'failed') {
    return { kind: 'failed', failure: locator.failure };
  }
  const remoteInput: PageCacheLookupInput = {
    ...input,
    remoteUrl: locator.url,
    ...(locator.locatorExpiresAt !== undefined
      ? { locatorExpiresAt: locator.locatorExpiresAt }
      : {}),
    ...(locator.referer !== undefined ? { referer: locator.referer } : {}),
  };

  // Desktop: main stores the page and returns only its URL and size. No bytes
  // reach this process, and a failure is final rather than a byte fallback.
  if (input.adapter.providerNetwork.fetchAndStore !== undefined) {
    const stored = await storeRemotePageInMain(remoteInput, { priority: 'foreground' });
    if (stored.kind === 'stored') {
      return {
        kind: 'resolved',
        result: {
          objectUrl: withDisplayCap(stored.objectUrl, input.maxDisplayEdge),
          fromCache: false,
          byteSize: stored.byteSize,
        },
      };
    }
    return {
      kind: 'failed',
      failure:
        stored.kind === 'failed'
          ? stored.failure
          : { code: 'storage', message: 'The page store is unavailable.' },
    };
  }

  const remote = await fetchPageBytes(remoteInput, { priority: 'foreground' });
  if (remote.kind === 'failed') {
    return { kind: 'failed', failure: remote.failure };
  }
  if (input.adapter.blobStorage.resolveUrl === undefined) {
    return showThenSavePage(remoteInput, remote);
  }

  // A store that serves pages by its own URLs has to hold the page before it can show it.
  const write = await storePageBlob({ ...remoteInput, ...remote });
  if (write.kind === 'failed') return { kind: 'failed', failure: write.failure };
  const storedUrl = await resolveStoredPageUrl(input.adapter, pageBlobKey(input));
  if (storedUrl.kind === 'refused') return { kind: 'failed', failure: storedUrl.failure };
  if (storedUrl.kind !== 'resolved') {
    return {
      kind: 'failed',
      failure: { code: 'storage', message: 'The page could not be stored.' },
    };
  }
  return {
    kind: 'resolved',
    result: {
      objectUrl: withDisplayCap(storedUrl.url, input.maxDisplayEdge),
      fromCache: false,
      byteSize: write.byteSize,
    },
  };
}

/** Downloaded pages whose save is still running, by blob key. */
const pageSaves = new Map<string, Promise<unknown>>();

/** Lets whoever asks for the page meanwhile wait for its save instead of downloading it again. */
function trackPageSave<T>(blobKey: string, save: Promise<T>): Promise<T> {
  const settled = save
    .catch(() => undefined)
    .finally(() => {
      if (pageSaves.get(blobKey) === settled) pageSaves.delete(blobKey);
    });
  pageSaves.set(blobKey, settled);
  return save;
}

/**
 * Web: shows a downloaded page at once and saves it behind it, so a page never waits for the disk.
 * A save that fails (a full device) costs a download next time, not the page being read.
 */
async function showThenSavePage(
  input: PageCacheLookupInput & { readonly retention?: CacheRetention },
  page: PageBytes,
): Promise<PageCacheLookupOutcome> {
  const gated = await gatePageBytes(input, page);
  if (!gated.ok) return { kind: 'failed', failure: gated.failure };
  const { mimeType } = gated;
  const objectUrl = await createObjectUrlFromBlob(
    input.adapter,
    page.data,
    mimeType,
    input.maxDisplayEdge,
  );
  if (objectUrl === undefined) {
    return {
      kind: 'failed',
      failure: { code: 'storage', message: 'The page could not be displayed.' },
    };
  }
  void trackPageSave(pageBlobKey(input), savePageBlob(input, { data: page.data, mimeType })).catch(
    () => undefined,
  );
  return {
    kind: 'resolved',
    result: { objectUrl, fromCache: false, byteSize: page.data.byteLength },
  };
}

export async function resolvePageObjectUrlOutcome(
  input: PageCacheLookupInput & {
    readonly retention?: CacheRetention;
    readonly refresh?: boolean;
  },
): Promise<PageCacheLookupOutcome> {
  if (input.refresh === true) return resolvePageObjectUrlUncached(input);

  const blobKey = pageBlobKey(input);
  // Shown a moment ago and still being saved: wait for that instead of downloading it again.
  await pageSaves.get(blobKey);
  const cached = await getCachedPageObjectUrlOutcome(input);
  if (cached.kind !== 'miss') {
    return cached;
  }

  const key = `${blobKey}\u0000${input.maxDisplayEdge === undefined ? 'original' : String(input.maxDisplayEdge)}`;
  const existing = inFlightPageResolutions.get(key);
  if (existing !== undefined) return existing;
  const promise = resolvePageObjectUrlUncached(input);
  inFlightPageResolutions.set(key, promise);
  try {
    return await promise;
  } finally {
    if (inFlightPageResolutions.get(key) === promise) inFlightPageResolutions.delete(key);
  }
}

export async function resolvePageObjectUrl(
  input: PageCacheLookupInput & {
    readonly retention?: CacheRetention;
    readonly refresh?: boolean;
  },
): Promise<PageCacheStoreResult | undefined> {
  const outcome = await resolvePageObjectUrlOutcome(input);
  return outcome.kind === 'resolved' ? outcome.result : undefined;
}

/** Returns a local URL (object URL, or `page://` on desktop) for a page, or undefined while loading / on cache miss. Never returns remote URLs. */
export async function resolvePageUrl(input: PageCacheLookupInput): Promise<string | undefined> {
  const result = await resolvePageObjectUrl(input);
  return result?.objectUrl;
}

interface ChapterPageRef {
  readonly providerId: string;
  readonly mangaId: string;
  readonly chapterId: string;
}

async function chapterPageEntries(
  db: AppDrizzleDb,
  input: ChapterPageRef,
): Promise<CacheEntryRecord[]> {
  const entries = await listCacheEntriesForManga(db, input.providerId, input.mangaId);
  return entries.filter(
    (entry) => entry.cacheKind === PAGE_CACHE_KIND && entry.chapterId === input.chapterId,
  );
}

/**
 * Reading a chapter never downgrades a download: the download retention is what
 * protects its pages from eviction, and `read` would hand them back to it.
 */
export async function markChapterPagesAsRead(
  db: AppDrizzleDb,
  input: ChapterPageRef,
): Promise<void> {
  const chapterEntries = (await chapterPageEntries(db, input)).filter(
    (entry) =>
      entry.metadata?.retention !== CACHE_RETENTION_READ &&
      entry.metadata?.retention !== CACHE_RETENTION_DOWNLOAD,
  );

  for (const entry of chapterEntries) {
    // react-doctor-disable-next-line react-doctor/async-await-in-loop -- one row per iteration against the browser-SQLite runtime; parallel upserts would only contend for the same write lock
    await upsertCacheEntry(db, {
      id: entry.id,
      providerId: entry.providerId,
      mangaId: entry.mangaId,
      ...(entry.chapterId !== undefined ? { chapterId: entry.chapterId } : {}),
      cacheKind: entry.cacheKind,
      ...(entry.sourceUrl !== undefined ? { sourceUrl: entry.sourceUrl } : {}),
      ...(entry.mimeType !== undefined ? { mimeType: entry.mimeType } : {}),
      byteSize: entry.byteSize,
      ...(entry.blobKey !== undefined ? { blobKey: entry.blobKey } : {}),
      metadata: { ...(entry.metadata ?? {}), retention: CACHE_RETENTION_READ },
    });
  }
}

/**
 * Promotes pages this chapter already cached (a read, a prefetch) to the download
 * retention, so a download adopts them instead of fetching them again and eviction
 * leaves them alone. Returns how many rows changed.
 */
export async function markChapterPagesDownloaded(
  db: AppDrizzleDb,
  input: ChapterPageRef,
): Promise<number> {
  const chapterEntries = (await chapterPageEntries(db, input)).filter(
    (entry) => entry.metadata?.retention !== CACHE_RETENTION_DOWNLOAD,
  );

  for (const entry of chapterEntries) {
    // react-doctor-disable-next-line react-doctor/async-await-in-loop -- one row per iteration against the browser-SQLite runtime; parallel upserts would only contend for the same write lock
    await upsertCacheEntry(db, {
      id: entry.id,
      providerId: entry.providerId,
      mangaId: entry.mangaId,
      ...(entry.chapterId !== undefined ? { chapterId: entry.chapterId } : {}),
      cacheKind: entry.cacheKind,
      ...(entry.sourceUrl !== undefined ? { sourceUrl: entry.sourceUrl } : {}),
      ...(entry.mimeType !== undefined ? { mimeType: entry.mimeType } : {}),
      byteSize: entry.byteSize,
      ...(entry.blobKey !== undefined ? { blobKey: entry.blobKey } : {}),
      metadata: { ...(entry.metadata ?? {}), retention: CACHE_RETENTION_DOWNLOAD },
    });
  }

  return chapterEntries.length;
}

export interface RemoveChapterCacheOutcome {
  readonly removedEntries: number;
  /** Bytes the deleted rows accounted for. */
  readonly removedBytes: number;
  /** Blobs whose delete failed; the next maintenance sweep reclaims them. */
  readonly failedBlobKeys: readonly string[];
}

/**
 * Removes one chapter's stored pages and their rows, for removing a download. Rows go
 * first in one statement, then blobs, so a row never outlives its blob; a failed blob
 * delete only leaves an orphan the next maintenance sweep retries.
 */
export async function removeChapterPageEntries(
  db: AppDrizzleDb,
  adapter: PlatformAdapter,
  input: ChapterPageRef,
): Promise<RemoveChapterCacheOutcome> {
  const entries = await chapterPageEntries(db, input);
  if (entries.length === 0) {
    return { removedEntries: 0, removedBytes: 0, failedBlobKeys: [] };
  }

  await deleteCacheEntries(
    db,
    entries.map((entry) => entry.id),
  );
  const entryIdByBlobKey = new Map(
    entries.flatMap((entry) =>
      entry.blobKey === undefined ? [] : [[entry.blobKey, entry.id] as const],
    ),
  );
  const blobs = await deleteBlobKeys(adapter, [...entryIdByBlobKey.keys()], {
    skip: async (key) => {
      if (isBlobWriteInFlight(key)) return true;
      const entryId = entryIdByBlobKey.get(key);
      return entryId !== undefined && (await getCacheEntryById(db, entryId)) !== undefined;
    },
  });
  const failed = new Set(blobs.failedKeys);
  const removed = entries.filter(
    (entry) => entry.blobKey === undefined || !failed.has(entry.blobKey),
  );

  return {
    removedEntries: removed.length,
    removedBytes: removed.reduce((sum, entry) => sum + entry.byteSize, 0),
    failedBlobKeys: blobs.failedKeys,
  };
}

export interface DownloadCacheUsage {
  readonly pages: number;
  readonly bytes: number;
  readonly byChapter: readonly {
    readonly chapterId: string;
    readonly providerId: string;
    readonly mangaId: string;
    readonly pages: number;
    readonly bytes: number;
  }[];
}

/** Bytes and pages held by download-retained cache rows, separate from the cache total. */
export async function summarizeDownloadCache(db: AppDrizzleDb): Promise<DownloadCacheUsage> {
  const entries = await listCacheEntriesByKind(db, PAGE_CACHE_KIND);
  const byChapter = new Map<
    string,
    { chapterId: string; providerId: string; mangaId: string; pages: number; bytes: number }
  >();
  let pages = 0;
  let bytes = 0;

  for (const entry of entries) {
    if (entry.metadata?.retention !== CACHE_RETENTION_DOWNLOAD) continue;
    if (entry.chapterId === undefined) continue;
    pages += 1;
    bytes += entry.byteSize;
    const existing = byChapter.get(entry.chapterId);
    if (existing === undefined) {
      byChapter.set(entry.chapterId, {
        chapterId: entry.chapterId,
        providerId: entry.providerId,
        mangaId: entry.mangaId,
        pages: 1,
        bytes: entry.byteSize,
      });
    } else {
      existing.pages += 1;
      existing.bytes += entry.byteSize;
    }
  }

  return { pages, bytes, byChapter: [...byChapter.values()] };
}

/**
 * Pages fetched at a time. A chapter holds hundreds of them and every fetch is a
 * full image decoded into memory, so an unbounded `Promise.all` fans out one
 * request per page the moment the reader opens. Four workers stay below the
 * shared per-host byte pacing gate (5) and leave room for the visible page.
 */
const PREFETCH_CONCURRENCY = 4;

export interface PrefetchPage {
  readonly pageIndex: number;
  readonly remoteUrl: string;
  /** Host-derived Referer beside the URL, when the pages operation opts in. */
  readonly referer?: string;
  readonly locatorExpiresAt?: string;
}

interface PrefetchPageFailure {
  readonly pageIndex: number;
  readonly code: PageCacheFailureCode;
}

export interface PrefetchQueueOutcome {
  /** Bytes downloaded by this run; cache hits are free. */
  readonly downloadedBytes: number;
  readonly cachedPages: number;
  readonly fetchedPages: number;
  readonly failedPages: number;
  /** One entry per page this run could not cache, with why. */
  readonly failures: readonly PrefetchPageFailure[];
  /**
   * A page hit a rate-limit refusal. Remaining queued pages were not issued,
   * so the sweep paused instead of queueing more requests for a parked host.
   */
  readonly rateLimited?: boolean;
  readonly retryAfterMs?: number;
}

/**
 * Runs `resolvePage` over `pages` with `PREFETCH_CONCURRENCY` workers. Cached
 * pages cost nothing; once the freshly downloaded bytes reach `budgetBytes`
 * no further pages are issued. `budgetBytes` 0 means unlimited. Fetches
 * already in flight when the budget is reached are not cancelled, so at most
 * `PREFETCH_CONCURRENCY` (4) pages can overshoot the budget. A rate-limit
 * failure stops issuing further pages for this sweep until the host park ends.
 */
export async function runPrefetchQueue(input: {
  readonly pages: readonly PrefetchPage[];
  readonly budgetBytes: number;
  /** Pages at a time, up to and by default `PREFETCH_CONCURRENCY`. */
  readonly concurrency?: number | undefined;
  readonly signal?: AbortSignal;
  /** Asked before each page: true issues no more, as when the source stopped answering. */
  readonly paused?: () => boolean;
  readonly resolvePage: (page: PrefetchPage) => Promise<PrefetchPageOutcome>;
  /** Called once per settled page, so a download can persist progress per page. */
  readonly onPage?: (page: PrefetchPage, outcome: PrefetchPageOutcome) => void | Promise<void>;
}): Promise<PrefetchQueueOutcome> {
  const queue = [...input.pages];
  let downloadedBytes = 0;
  let cachedPages = 0;
  let fetchedPages = 0;
  let failedPages = 0;
  const failures: PrefetchPageFailure[] = [];
  let rateLimited = false;
  let retryAfterMs: number | undefined;
  const stopped = (): boolean =>
    rateLimited ||
    input.paused?.() === true ||
    (input.budgetBytes > 0 && downloadedBytes >= input.budgetBytes) ||
    input.signal?.aborted === true;

  const worker = async (): Promise<void> => {
    for (let page = queue.shift(); page !== undefined; page = queue.shift()) {
      if (stopped()) return;
      // oxlint-disable-next-line eslint/no-await-in-loop
      // react-doctor-disable-next-line react-doctor/async-await-in-loop -- the bounded worker pool IS the prefetch limiter
      const result = await input.resolvePage(page);
      if (result.status === 'failed') {
        failedPages += 1;
        failures.push({ pageIndex: page.pageIndex, code: result.failure.code });
        if (result.failure.rateLimited === true) {
          rateLimited = true;
          const horizon = result.failure.retryAfterMs ?? 0;
          retryAfterMs = Math.max(retryAfterMs ?? 0, horizon);
        }
      } else if (result.status === 'cached') {
        cachedPages += 1;
      } else {
        fetchedPages += 1;
        downloadedBytes += result.byteSize;
      }
      // oxlint-disable-next-line eslint/no-await-in-loop
      // react-doctor-disable-next-line react-doctor/async-await-in-loop -- progress must be written in settle order, so the page write follows its page
      await input.onPage?.(page, result);
    }
  };

  const workers = Math.min(input.concurrency ?? PREFETCH_CONCURRENCY, PREFETCH_CONCURRENCY);
  await Promise.all(Array.from({ length: Math.min(workers, queue.length) }, worker));
  return {
    downloadedBytes,
    cachedPages,
    fetchedPages,
    failedPages,
    failures,
    ...(rateLimited ? { rateLimited: true } : {}),
    ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
  };
}

export async function prefetchChapterPages(
  input: Omit<PageCacheLookupInput, 'pageIndex' | 'remoteUrl'> & {
    readonly pages: readonly PrefetchPage[];
    readonly retention?: CacheRetention;
    /** Maximum newly downloaded bytes; 0 or omitted means unlimited. */
    readonly budgetBytes?: number;
    /** Pages at a time; fewer for pages nobody is waiting for. */
    readonly concurrency?: number;
    /** Downloads set this: a row whose blob is gone must be fetched again. */
    readonly verifyCachedBlobs?: boolean;
    readonly signal?: AbortSignal;
    /** After an abort, still saves the pages whose download had started. */
    readonly keepStarted?: boolean;
    readonly paused?: () => boolean;
    readonly onPage?: (page: PrefetchPage, outcome: PrefetchPageOutcome) => void | Promise<void>;
  },
): Promise<PrefetchQueueOutcome> {
  // One chapter-scoped read beats one existence check per page on every reader
  // mount and settings edit.
  const cachedIndexes = new Set(
    await listCachedChapterPageIndexes(input.db, {
      providerId: String(input.providerId),
      mangaId: String(input.mangaId),
      chapterId: String(input.chapterId),
      ...(input.verifyCachedBlobs === true ? { adapter: input.adapter } : {}),
      ...(input.imageCapabilities !== undefined
        ? { imageCapabilities: input.imageCapabilities }
        : {}),
    }),
  );

  return runPrefetchQueue({
    pages: input.pages,
    budgetBytes: input.budgetBytes ?? 0,
    concurrency: input.concurrency,
    ...(input.signal !== undefined ? { signal: input.signal } : {}),
    ...(input.paused !== undefined ? { paused: input.paused } : {}),
    ...(input.onPage !== undefined ? { onPage: input.onPage } : {}),
    resolvePage: (page) =>
      cachedIndexes.has(page.pageIndex)
        ? Promise.resolve<PrefetchPageOutcome>({ status: 'cached', byteSize: 0 })
        : prefetchPageToCache(
            {
              db: input.db,
              adapter: input.adapter,
              providerId: input.providerId,
              mangaId: input.mangaId,
              chapterId: input.chapterId,
              pageIndex: page.pageIndex,
              remoteUrl: page.remoteUrl,
              ...(page.referer !== undefined ? { referer: page.referer } : {}),
              ...(page.locatorExpiresAt !== undefined
                ? { locatorExpiresAt: page.locatorExpiresAt }
                : {}),
              ...(input.refreshPageLocator !== undefined
                ? { refreshPageLocator: input.refreshPageLocator }
                : {}),
              ...(input.retention !== undefined ? { retention: input.retention } : {}),
              ...(input.verifyCachedBlobs === true ? { verifyCached: true } : {}),
              ...(input.keepStarted === true ? { keepStarted: true } : {}),
            },
            input.signal,
          ),
  });
}

/**
 * Whether a cached row's bytes are still stored and displayable. A row can outlive
 * its blob after a crash or a failed delete, and a legacy row can carry lying
 * metadata: counting either would report a chapter complete with a page that cannot
 * render.
 *
 * - URL-serving store (desktop): `resolveUrl` gates the stored header bytes in main
 *   before returning a URL (one bounded 64-byte ranged read); a typed gate error is
 *   not displayable.
 * - Byte-serving store (web): `get` already loads the blob for this existence check,
 *   so the same byte gate as cached display runs on that data at no extra read cost.
 */
async function cachedBlobDisplayable(
  adapter: PlatformAdapter,
  blobKey: string,
  recordedMimeType: string | undefined,
  capabilities: ImageDecodeCapabilities,
): Promise<boolean> {
  if (adapter.blobStorage.resolveUrl !== undefined) {
    const resolved = await adapter.blobStorage.resolveUrl(blobKey);
    return resolved.ok && resolved.value !== undefined;
  }
  const stored = await adapter.blobStorage.get(blobKey);
  if (!stored.ok || stored.value === undefined) return false;
  return gateCachedImageBytes(
    stored.value.data,
    stored.value.mimeType || recordedMimeType || '',
    capabilities,
  ).ok;
}

/**
 * Page indexes of a chapter that have a cache entry and, when an adapter is given, bytes
 * that are still stored and pass the display gate. Ascending.
 *
 * Recorded MIME is always gated (an unsupported legacy row is never counted). With an
 * adapter, storage presence and bytes are checked too: URL-serving stores gate in main
 * with a bounded 64-byte ranged read, and byte-serving stores gate the blob they already
 * read for existence. Without an adapter this remains a metadata-only cache hint;
 * completion callers (downloads, offline listing, verified prefetch) always pass one.
 */
export async function listCachedChapterPageIndexes(
  db: AppDrizzleDb,
  input: {
    readonly providerId: string;
    readonly mangaId: string;
    readonly chapterId: string;
    /** Verifies each row's blob and bytes; without it only recorded metadata is checked (cache hints). */
    readonly adapter?: PlatformAdapter;
    /** Explicit runtime decode profile (tests/host); production probes once. */
    readonly imageCapabilities?: ImageDecodeCapabilities | undefined;
  },
): Promise<number[]> {
  const [entries, capabilities] = await Promise.all([
    listCacheEntriesForManga(db, input.providerId, input.mangaId),
    imageDecodeCapabilities(input.imageCapabilities),
  ]);
  const candidates = entries.flatMap((entry) => {
    if (entry.cacheKind !== PAGE_CACHE_KIND || entry.chapterId !== input.chapterId) return [];
    const pageIndex = entry.metadata?.pageIndex;
    if (typeof pageIndex !== 'number') return [];
    if (entry.blobKey === undefined || entry.blobKey === '') return [];
    // Unsupported recorded types (legacy image/jxl) are not cached-complete.
    if (gateCachedImageMetadata(entry.mimeType, capabilities) !== undefined) return [];
    return [{ pageIndex, blobKey: entry.blobKey, mimeType: entry.mimeType }];
  });
  const adapter = input.adapter;
  // Bounded: web reads whole blobs, so a 200-page chapter must not open 200 at once.
  const verified = await (async function verifyFrom(
    start: number,
    collected: { readonly pageIndex: number; readonly present: boolean }[],
  ): Promise<{ readonly pageIndex: number; readonly present: boolean }[]> {
    if (start >= candidates.length) return collected;
    const rows = await Promise.all(
      candidates.slice(start, start + 4).map(async ({ pageIndex, blobKey, mimeType }) => ({
        pageIndex,
        present:
          adapter === undefined ||
          (await cachedBlobDisplayable(adapter, blobKey, mimeType, capabilities)),
      })),
    );
    return verifyFrom(start + 4, [...collected, ...rows]);
  })(0, []);
  const indexes = new Set(verified.filter((page) => page.present).map((page) => page.pageIndex));

  return [...indexes].sort((left, right) => left - right);
}
