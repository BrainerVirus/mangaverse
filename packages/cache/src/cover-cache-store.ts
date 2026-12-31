import type { AppDrizzleDb, CacheEntryRecord } from '@app/db';
import {
  getCacheEntryByKey,
  listCacheEntriesByKind,
  listInstalledExtensions,
  summarizeCacheStorage,
  upsertCacheEntry,
} from '@app/db';
import type { PlatformAdapter } from '@app/platform';
import type { ImageDecodeCapabilities, MangaId, ProviderId, ProviderManifest } from '@app/shared';

import {
  buildCoverBlobKey,
  buildCoverCacheEntryId,
  buildCoverPageKey,
  COVER_CACHE_KIND,
} from './constants.js';
import { withBlobWrite } from './blob-writes.js';
import {
  expectByteFetch,
  scheduleByteFetch,
  type ByteFetchPriority,
} from './byte-fetch-scheduler.js';
import { isPlaceholderImage, PLACEHOLDER_IMAGE_FAILURE } from './placeholder-images.js';
import { noteCacheUse } from './touch-throttle.js';
import {
  gateCachedImageBytes,
  gateCachedImageMetadata,
  imageCacheFailureFromError,
  imageCacheFailureFromGateError,
  imageDecodeCapabilities,
  type CoverCacheFailure,
} from './image-codec.js';

export interface CoverCacheLookupInput {
  readonly db: AppDrizzleDb;
  readonly adapter: PlatformAdapter;
  readonly providerId: ProviderId | string;
  readonly mangaId: MangaId | string;
  readonly remoteUrl: string;
  /**
   * The URL came from the user (a custom cover), not the provider manifest. It
   * bypasses only the provider allowlist; main still enforces its public-URL,
   * redirect, size and time checks.
   */
  readonly userProvided?: boolean;
  /** Explicit runtime decode profile (tests/host); production probes once. */
  readonly imageCapabilities?: ImageDecodeCapabilities | undefined;
  /** Byte-fetch queue priority; defaults to `'foreground'`. */
  readonly priority?: ByteFetchPriority;
  /**
   * Whether a 429 rate-limit refusal waits out the host park and retries in the
   * byte-fetch scheduler. Defaults to `true`; optional upgrades (such as 512px
   * hero covers) set `false` so they never retry ahead of small covers.
   */
  readonly retryOnRateLimit?: boolean;
  /**
   * Aborted when nobody needs the cover any more. A download still in line is dropped once every
   * caller has left; one that has started finishes and warms the cache.
   */
  readonly signal?: AbortSignal;
  /** Whether the card is on screen now, not only near it: those covers go first. */
  readonly onScreen?: () => boolean;
}

export interface CoverCacheStoreResult {
  readonly objectUrl: string;
  readonly fromCache: boolean;
}

export type CoverCacheLookupOutcome =
  | { readonly kind: 'resolved'; readonly result: CoverCacheStoreResult }
  | { readonly kind: 'miss' }
  | { readonly kind: 'failed'; readonly failure: CoverCacheFailure };

export interface CoverCacheUsageSummary {
  readonly totalBytes: number;
  readonly totalCount: number;
}

/**
 * How long a cover stays queued behind a rate-limit park. Its slot already shows the quiet
 * placeholder, so it waits and then loads; only a park longer than this counts as a failure.
 */
const COVER_PARK_WAIT_MS = 15 * 60_000;

interface InFlightCoverResolution {
  readonly promise: Promise<CoverCacheLookupOutcome>;
  readonly priority: ByteFetchPriority;
  readonly retryOnRateLimit: boolean;
  readonly controller: AbortController;
  /** Every caller still waiting, as a question: is its card on screen now? */
  readonly callers: Set<() => boolean>;
}

/**
 * Waits for a shared resolution and counts this caller in it. The last one to leave takes the
 * download out of the line; a caller that joined just then asks again instead of failing with it.
 */
async function joinResolution(
  entry: InFlightCoverResolution,
  input: CoverCacheLookupInput,
): Promise<CoverCacheLookupOutcome> {
  const { signal } = input;
  const caller = () => input.onScreen?.() ?? true;
  entry.callers.add(caller);
  const leave = () => {
    entry.callers.delete(caller);
    if (entry.callers.size === 0) entry.controller.abort();
  };
  if (signal?.aborted === true) leave();
  else signal?.addEventListener('abort', leave, { once: true });
  const outcome = await entry.promise.finally(() => signal?.removeEventListener('abort', leave));
  const dropped = outcome.kind === 'failed' && entry.controller.signal.aborted;
  return dropped && signal?.aborted !== true ? resolveCoverObjectUrlOutcome(input) : outcome;
}

const inFlightResolutions = new WeakMap<
  AppDrizzleDb,
  WeakMap<PlatformAdapter, Map<string, Set<InFlightCoverResolution>>>
>();

function inFlightMapFor(
  db: AppDrizzleDb,
  adapter: PlatformAdapter,
): Map<string, Set<InFlightCoverResolution>> {
  let byAdapter = inFlightResolutions.get(db);
  if (byAdapter === undefined) {
    byAdapter = new WeakMap();
    inFlightResolutions.set(db, byAdapter);
  }
  let map = byAdapter.get(adapter);
  if (map === undefined) {
    map = new Map();
    byAdapter.set(adapter, map);
  }
  return map;
}

function isCompatibleInFlight(
  existing: InFlightCoverResolution,
  requestedPriority: ByteFetchPriority,
  requestedRetryOnRateLimit: boolean,
): boolean {
  const prioritySatisfied =
    existing.priority === 'foreground' || requestedPriority === 'background';
  const retrySatisfied = existing.retryOnRateLimit || !requestedRetryOnRateLimit;
  return prioritySatisfied && retrySatisfied;
}

function inFlightStrength(entry: InFlightCoverResolution): number {
  return (entry.priority === 'foreground' ? 2 : 0) + (entry.retryOnRateLimit ? 1 : 0);
}

function selectCompatibleInFlight(
  entries: ReadonlySet<InFlightCoverResolution>,
  requestedPriority: ByteFetchPriority,
  requestedRetryOnRateLimit: boolean,
): InFlightCoverResolution | undefined {
  let best: InFlightCoverResolution | undefined;
  let bestStrength = -1;
  for (const existing of entries) {
    if (!isCompatibleInFlight(existing, requestedPriority, requestedRetryOnRateLimit)) continue;
    const strength = inFlightStrength(existing);
    if (strength > bestStrength) {
      best = existing;
      bestStrength = strength;
    }
  }
  return best;
}

/**
 * The host-derived cover Referer a provider manifest opts into (recipe root
 * `imageReferer: 'origin'`): `<source origin>/`, never free text. Absent for
 * providers that do not opt in, so their cover requests stay unchanged.
 */
function coverImageReferer(manifest: ProviderManifest | undefined): string | undefined {
  if (manifest === undefined || manifest.imageReferer !== 'origin') return undefined;
  if (!URL.canParse(manifest.source.url)) return undefined;
  const source = new URL(manifest.source.url);
  if (source.protocol !== 'https:' || source.username !== '' || source.password !== '') {
    return undefined;
  }
  return `${source.origin}/`;
}

const REFERER_CACHE_TTL_MS = 60_000;

interface ProviderRefererSnapshot {
  readonly expiresAt: number;
  readonly promise: Promise<ReadonlyMap<string, string | undefined>>;
}

const providerRefererCache = new WeakMap<AppDrizzleDb, ProviderRefererSnapshot>();

async function resolveProviderImageReferer(
  db: AppDrizzleDb,
  providerId: string,
): Promise<string | undefined> {
  const now = Date.now();
  let snapshot = providerRefererCache.get(db);
  if (snapshot === undefined || now >= snapshot.expiresAt) {
    const promise = listInstalledExtensions(db)
      .then((installed) => {
        const map = new Map<string, string | undefined>();
        for (const row of installed) {
          map.set(String(row.id), coverImageReferer(row.manifest));
        }
        return map as ReadonlyMap<string, string | undefined>;
      })
      .catch((error: unknown) => {
        if (providerRefererCache.get(db)?.promise === promise) {
          providerRefererCache.delete(db);
        }
        throw error;
      });
    snapshot = { expiresAt: now + REFERER_CACHE_TTL_MS, promise };
    providerRefererCache.set(db, snapshot);
  }
  const map = await snapshot.promise;
  return map.get(providerId);
}

type StoredCoverUrl =
  | { readonly kind: 'none' }
  | { readonly kind: 'missing' }
  | { readonly kind: 'resolved'; readonly url: string }
  | { readonly kind: 'refused'; readonly failure: CoverCacheFailure };

/**
 * The store's own URL for a cover, when it serves covers by URL (desktop: `page://`).
 * `none` means this store has none, so the caller reads IndexedDB bytes instead. A
 * main-side serve gate refusal (legacy cover row with lying metadata/bytes) stays
 * typed; other URL-lookup failures keep the existing byte fallback.
 */
async function resolveStoredCoverUrl(
  adapter: PlatformAdapter,
  blobKey: string,
): Promise<StoredCoverUrl> {
  if (adapter.blobStorage.resolveUrl === undefined) return { kind: 'none' };
  const result = await adapter.blobStorage.resolveUrl(blobKey);
  if (!result.ok) {
    const refusal = imageCacheFailureFromGateError(result.error);
    return refusal === undefined ? { kind: 'none' } : { kind: 'refused', failure: refusal };
  }
  return result.value === undefined ? { kind: 'missing' } : { kind: 'resolved', url: result.value };
}

async function createObjectUrlFromBlob(
  adapter: PlatformAdapter,
  data: ArrayBuffer,
  mimeType: string,
): Promise<string | undefined> {
  const result = await adapter.blobStorage.createObjectUrl(data, mimeType);
  return result.ok ? result.value : undefined;
}

interface PendingCoverRead {
  readonly providerId: string;
  readonly mangaId: string;
  readonly resolve: (entry: CacheEntryRecord | undefined) => void;
  readonly reject: (error: unknown) => void;
}

const pendingCoverReads = new WeakMap<AppDrizzleDb, PendingCoverRead[]>();

function flushCoverReads(db: AppDrizzleDb): void {
  const batch = pendingCoverReads.get(db);
  pendingCoverReads.delete(db);
  if (batch === undefined || batch.length === 0) return;

  if (batch.length === 1) {
    const single = batch[0]!;
    void getCacheEntryByKey(db, {
      providerId: single.providerId,
      mangaId: single.mangaId,
      cacheKind: COVER_CACHE_KIND,
    }).then(single.resolve, single.reject);
    return;
  }

  // Coalesce a grid's simultaneous cover lookups into one cover-kind scan; rows arrive ordered by
  // lastAccessAt ascending, so later entries overwrite earlier ones to match getCacheEntryByKey.
  void listCacheEntriesByKind(db, COVER_CACHE_KIND).then(
    (entries) => {
      const byKey = new Map<string, CacheEntryRecord>();
      for (const entry of entries) {
        byKey.set(`${entry.providerId}\u0000${entry.mangaId}`, entry);
      }
      for (const waiter of batch) {
        waiter.resolve(byKey.get(`${waiter.providerId}\u0000${waiter.mangaId}`));
      }
    },
    (error: unknown) => {
      for (const waiter of batch) waiter.reject(error);
    },
  );
}

/**
 * Reads one cover's cache metadata row, coalescing concurrent lookups from the same microtask
 * (a freshly mounted grid or rail) into a single DB call without caching across ticks.
 */
function readCoverCacheEntry(
  db: AppDrizzleDb,
  providerId: string,
  mangaId: string,
): Promise<CacheEntryRecord | undefined> {
  return new Promise<CacheEntryRecord | undefined>((resolve, reject) => {
    let batch = pendingCoverReads.get(db);
    if (batch === undefined) {
      batch = [];
      pendingCoverReads.set(db, batch);
      queueMicrotask(() => flushCoverReads(db));
    }
    batch.push({ providerId, mangaId, resolve, reject });
  });
}

export async function getCachedCoverObjectUrlOutcome(
  input: CoverCacheLookupInput,
): Promise<CoverCacheLookupOutcome> {
  const providerId = String(input.providerId);
  const mangaId = String(input.mangaId);
  const [entry, capabilities] = await Promise.all([
    readCoverCacheEntry(input.db, providerId, mangaId),
    imageDecodeCapabilities(input.imageCapabilities),
  ]);

  // The entry is keyed by provider + manga, so a changed source URL (for
  // example a custom cover) must miss instead of painting the previous blob.
  if (entry?.blobKey === undefined || entry.sourceUrl !== input.remoteUrl) {
    return { kind: 'miss' };
  }

  const metadataFailure = gateCachedImageMetadata(entry.mimeType, capabilities);
  if (metadataFailure !== undefined) {
    return { kind: 'failed', failure: metadataFailure };
  }

  const storedUrl = await resolveStoredCoverUrl(input.adapter, entry.blobKey);
  if (storedUrl.kind === 'refused') {
    return { kind: 'failed', failure: storedUrl.failure };
  }
  if (storedUrl.kind === 'missing') return { kind: 'miss' };
  if (storedUrl.kind === 'resolved') {
    noteCacheUse(input.db, entry.id);
    return { kind: 'resolved', result: { objectUrl: storedUrl.url, fromCache: true } };
  }

  const blobResult = await input.adapter.blobStorage.get(entry.blobKey);
  if (!blobResult.ok || blobResult.value === undefined) {
    return { kind: 'miss' };
  }
  // Stored before this check existed: fetch the real cover over it.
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
  );
  if (objectUrl === undefined) {
    return {
      kind: 'failed',
      failure: { code: 'storage', message: 'The cover could not be displayed.' },
    };
  }

  noteCacheUse(input.db, entry.id);
  return { kind: 'resolved', result: { objectUrl, fromCache: true } };
}

export async function getCachedCoverObjectUrl(
  input: CoverCacheLookupInput,
): Promise<CoverCacheStoreResult | undefined> {
  const outcome = await getCachedCoverObjectUrlOutcome(input);
  return outcome.kind === 'resolved' ? outcome.result : undefined;
}

interface DownloadedCover {
  readonly data: ArrayBuffer;
  readonly mimeType: string;
}

/** The downloaded cover as an image this device can show, before anything is stored. */
async function displayDownloadedCover(
  input: CoverCacheLookupInput,
  cover: DownloadedCover,
): Promise<{ readonly outcome: CoverCacheLookupOutcome; readonly mimeType: string }> {
  const refused = (failure: CoverCacheFailure) => ({
    outcome: { kind: 'failed', failure } as const,
    mimeType: cover.mimeType,
  });
  if (await isPlaceholderImage(cover.data)) return refused(PLACEHOLDER_IMAGE_FAILURE);
  const capabilities = await imageDecodeCapabilities(input.imageCapabilities);
  const gated = gateCachedImageBytes(cover.data, cover.mimeType, capabilities);
  if (!gated.ok) return refused(gated.failure);
  const objectUrl = await createObjectUrlFromBlob(input.adapter, cover.data, gated.mimeType);
  if (objectUrl === undefined) {
    return refused({ code: 'storage', message: 'The cover could not be displayed.' });
  }
  return {
    outcome: { kind: 'resolved', result: { objectUrl, fromCache: false } },
    mimeType: gated.mimeType,
  };
}

async function saveDownloadedCover(
  input: CoverCacheLookupInput,
  { data, mimeType }: DownloadedCover,
): Promise<CoverCacheFailure | undefined> {
  const providerId = String(input.providerId);
  const mangaId = String(input.mangaId);
  const blobKey = buildCoverBlobKey(providerId, mangaId);
  const putError = await withBlobWrite(blobKey, async () => {
    const put = await input.adapter.blobStorage.put(blobKey, data, mimeType);
    if (!put.ok) return put.error;
    await upsertCacheEntry(input.db, {
      id: buildCoverCacheEntryId(providerId, mangaId),
      providerId,
      mangaId,
      cacheKind: COVER_CACHE_KIND,
      sourceUrl: input.remoteUrl,
      mimeType,
      byteSize: data.byteLength,
      blobKey,
    });
    return undefined;
  });
  return putError === undefined ? undefined : imageCacheFailureFromError(putError, 'storage');
}

/** Covers on screen whose save is still running, by blob key. */
const coverSaves = new Map<string, Promise<unknown>>();

/**
 * Shows a downloaded cover at once and saves it behind it, so a cover never waits for the disk. A
 * save that fails (a full device) costs a download next time, not the cover on screen now.
 */
async function showThenSaveCover(
  input: CoverCacheLookupInput,
  cover: DownloadedCover,
): Promise<CoverCacheLookupOutcome> {
  const { outcome, mimeType } = await displayDownloadedCover(input, cover);
  if (outcome.kind === 'resolved') {
    const blobKey = buildCoverBlobKey(String(input.providerId), String(input.mangaId));
    const save = saveDownloadedCover(input, { data: cover.data, mimeType })
      .catch(() => undefined)
      .finally(() => {
        if (coverSaves.get(blobKey) === save) coverSaves.delete(blobKey);
      });
    coverSaves.set(blobKey, save);
  }
  return outcome;
}

export async function storeCoverInCache(
  input: CoverCacheLookupInput & {
    readonly data: ArrayBuffer;
    readonly mimeType: string;
  },
): Promise<CoverCacheStoreResult | undefined> {
  const { outcome, mimeType } = await displayDownloadedCover(input, input);
  if (outcome.kind !== 'resolved') return undefined;
  const failure = await saveDownloadedCover(input, { data: input.data, mimeType });
  if (failure === undefined) return outcome.result;
  void input.adapter.blobStorage.revokeObjectUrl(outcome.result.objectUrl);
  return undefined;
}

/**
 * Desktop path: main fetches the cover and writes it to the page store. A provider
 * cover runs under the provider's allowlist; a user-supplied custom cover runs
 * through the user-initiated path, which keeps every SSRF/size/time check but has
 * no manifest to authorize the host. Returns its `page://` URL, never the bytes.
 */
async function storeCoverInMain(
  input: CoverCacheLookupInput,
  capabilities: ImageDecodeCapabilities,
  referer: string | undefined,
): Promise<CoverCacheLookupOutcome> {
  const providerId = String(input.providerId);
  const mangaId = String(input.mangaId);
  const blobKey = buildCoverPageKey(providerId, mangaId);
  const userProvided = input.userProvided === true;

  // Main writes the file, so the guard must start before that call: a sweep in the window
  // between the file landing and the row upsert would see a row-less, not-in-flight blob
  // and reclaim it. Holding the key from before the request through the upsert closes it.
  const stored = await withBlobWrite(blobKey, async (): Promise<CoverCacheLookupOutcome> => {
    const fetchAndStoreUser = input.adapter.providerNetwork.fetchAndStoreUserInitiated;
    const fetchAndStoreProvider = input.adapter.providerNetwork.fetchAndStore;
    let runFetch: () => ReturnType<NonNullable<typeof fetchAndStoreProvider>>;
    if (userProvided) {
      if (fetchAndStoreUser === undefined) {
        return {
          kind: 'failed',
          failure: { code: 'storage', message: 'The cover store is unavailable.' },
        };
      }
      runFetch = () => fetchAndStoreUser({ url: input.remoteUrl, key: blobKey });
    } else {
      if (fetchAndStoreProvider === undefined) {
        return {
          kind: 'failed',
          failure: { code: 'storage', message: 'The cover store is unavailable.' },
        };
      }
      runFetch = () =>
        fetchAndStoreProvider({
          providerId,
          url: input.remoteUrl,
          key: blobKey,
          ...(referer !== undefined ? { referer } : {}),
        });
    }
    const result = await scheduleByteFetch({
      url: input.remoteUrl,
      priority: input.priority ?? 'foreground',
      newestFirst: true,
      onScreen: input.onScreen,
      signal: input.signal,
      ...(input.retryOnRateLimit === false ? {} : { maxParkWaitMs: COVER_PARK_WAIT_MS }),
      run: runFetch,
    });
    if (result === undefined) {
      return {
        kind: 'failed',
        failure: { code: 'storage', message: 'The cover store is unavailable.' },
      };
    }
    if (!result.ok) {
      return { kind: 'failed', failure: imageCacheFailureFromError(result.error, 'storage') };
    }
    if (result.value === undefined) {
      return {
        kind: 'failed',
        failure: { code: 'storage', message: 'The cover store is unavailable.' },
      };
    }
    const value = result.value;
    const metadataFailure = gateCachedImageMetadata(value.mimeType, capabilities);
    if (metadataFailure !== undefined) return { kind: 'failed', failure: metadataFailure };
    await upsertCacheEntry(input.db, {
      id: buildCoverCacheEntryId(providerId, mangaId),
      providerId,
      mangaId,
      cacheKind: COVER_CACHE_KIND,
      sourceUrl: input.remoteUrl,
      mimeType: value.mimeType,
      byteSize: value.byteSize,
      blobKey,
    });
    return { kind: 'resolved', result: { objectUrl: value.url, fromCache: false } };
  });
  return stored;
}

async function fetchRemoteCover(
  adapter: PlatformAdapter,
  providerId: string,
  remoteUrl: string,
  userProvided: boolean,
  referer: string | undefined,
  priority: ByteFetchPriority,
  retryOnRateLimit: boolean,
  signal: AbortSignal,
  onScreen: () => boolean,
): Promise<
  | { readonly kind: 'fetched'; readonly data: ArrayBuffer; readonly mimeType: string }
  | { readonly kind: 'failed'; readonly failure: CoverCacheFailure }
> {
  // Web has no main process; the same manifest-domain table the provider adapter
  // enforces also gates cover bytes fetched here. A user-supplied custom cover
  // bypasses the provider allowlist, exactly like the desktop user-initiated path.
  if (
    !userProvided &&
    adapter.providerNetwork.isAllowedHost !== undefined &&
    !adapter.providerNetwork.isAllowedHost(providerId, remoteUrl)
  ) {
    return {
      kind: 'failed',
      failure: { code: 'network', message: 'This cover host is not allowed by the provider.' },
    };
  }
  // Web also checks the URL a redirect lands on, so the declared host cannot
  // hand bytes over from an undeclared one; desktop leaves that to main.
  const result = await scheduleByteFetch({
    url: remoteUrl,
    priority,
    newestFirst: true,
    onScreen,
    signal,
    ...(retryOnRateLimit ? { maxParkWaitMs: COVER_PARK_WAIT_MS } : {}),
    run: () =>
      adapter.network.fetchBytes(
        remoteUrl,
        userProvided
          ? undefined
          : { providerId, ...(referer !== undefined ? { referer } : {}), operation: 'cover' },
      ),
  });
  if (!result.ok) {
    return { kind: 'failed', failure: imageCacheFailureFromError(result.error, 'network') };
  }
  if (result.value === undefined) {
    return {
      kind: 'failed',
      failure: { code: 'network', message: 'The cover could not be downloaded.' },
    };
  }
  return { kind: 'fetched', data: result.value.data, mimeType: result.value.mimeType };
}

export async function resolveCoverObjectUrlOutcome(
  input: CoverCacheLookupInput,
): Promise<CoverCacheLookupOutcome> {
  const fetchKey = `${buildCoverBlobKey(
    String(input.providerId),
    String(input.mangaId),
  )}\u0000${input.userProvided === true ? '1' : '0'}\u0000${input.remoteUrl}`;
  const priority: ByteFetchPriority = input.priority ?? 'foreground';
  const retryOnRateLimit = input.retryOnRateLimit !== false;
  const inFlight = inFlightMapFor(input.db, input.adapter);
  let activeEntries = inFlight.get(fetchKey);
  if (activeEntries !== undefined) {
    const compatible = selectCompatibleInFlight(activeEntries, priority, retryOnRateLimit);
    if (compatible !== undefined) {
      return joinResolution(compatible, input);
    }
  }

  let entry!: InFlightCoverResolution;
  const controller = new AbortController();
  const callers = new Set<() => boolean>();
  const onScreen = () => [...callers].some((shown) => shown());
  const noFetchNeeded = expectByteFetch(input.remoteUrl, onScreen);
  const resolutionPromise = (async (): Promise<CoverCacheLookupOutcome> => {
    // Shown a moment ago and still being saved: wait for that instead of downloading it again.
    await coverSaves.get(buildCoverBlobKey(String(input.providerId), String(input.mangaId)));
    const cached = await getCachedCoverObjectUrlOutcome(input);
    if (cached.kind !== 'miss') {
      return cached;
    }

    const capabilitiesPromise = imageDecodeCapabilities(input.imageCapabilities);
    const referer =
      input.userProvided === true
        ? undefined
        : await resolveProviderImageReferer(input.db, String(input.providerId));
    const canStoreInMain =
      input.userProvided === true
        ? input.adapter.providerNetwork.fetchAndStoreUserInitiated !== undefined
        : input.adapter.providerNetwork.fetchAndStore !== undefined;
    if (canStoreInMain) {
      return storeCoverInMain(
        { ...input, signal: controller.signal, onScreen },
        await capabilitiesPromise,
        referer,
      );
    }
    const remote = await fetchRemoteCover(
      input.adapter,
      String(input.providerId),
      input.remoteUrl,
      input.userProvided === true,
      referer,
      priority,
      retryOnRateLimit,
      controller.signal,
      onScreen,
    );
    if (remote.kind === 'failed') {
      return remote;
    }
    const capabilities = await capabilitiesPromise;
    return showThenSaveCover({ ...input, imageCapabilities: capabilities }, remote);
  })().finally(() => {
    noFetchNeeded();
    const entries = inFlight.get(fetchKey);
    if (entries === undefined) return;
    entries.delete(entry);
    if (entries.size === 0) {
      inFlight.delete(fetchKey);
    }
  });

  entry = { promise: resolutionPromise, priority, retryOnRateLimit, controller, callers };
  if (activeEntries === undefined) {
    activeEntries = new Set();
    inFlight.set(fetchKey, activeEntries);
  }
  activeEntries.add(entry);
  return joinResolution(entry, input);
}

export async function resolveCoverObjectUrl(
  input: CoverCacheLookupInput,
): Promise<CoverCacheStoreResult | undefined> {
  const outcome = await resolveCoverObjectUrlOutcome(input);
  return outcome.kind === 'resolved' ? outcome.result : undefined;
}

export async function getCoverCacheUsage(db: AppDrizzleDb): Promise<CoverCacheUsageSummary> {
  const summary = await summarizeCacheStorage(db);
  return {
    totalBytes: summary.totalBytes,
    totalCount: summary.totalCount,
  };
}

/** Returns a local blob URL for a cover, or undefined while loading / on cache miss. Never returns remote URLs. */
export async function resolveCoverUrl(input: CoverCacheLookupInput): Promise<string | undefined> {
  const result = await resolveCoverObjectUrl(input);
  return result?.objectUrl;
}
