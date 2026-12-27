/**
 * W6 metadata & cover read-through cache + single-flight coalescing.
 *
 * Only already-validated, reviewed JSON/HTML metadata GETs (operations
 * `search`, `browseLatest`, `browsePopular`, `detail`, `chapters`) and `cover`
 * image resources enter this cache. The caller runs auth, kill-switch,
 * policy/plan, account quota and daily-budget checks before asking the cache;
 * cache misses also check park state and host quota before fetching upstream.
 * The key never contains a caller token: it is scoped to provider + version +
 * plan digest + operation + target URL. Chapter `page` image bodies are never
 * stored here.
 *
 * In production the Cloudflare Cache API (`caches.default`) is the shared
 * ephemeral store; when it is unavailable (local tests/Node) an in-isolate
 * TTL Map is used. Every read hands out its own Response body copy so
 * concurrent callers never share a consumed stream.
 *
 * The Cache API ignores `stale-while-revalidate` and `stale-if-error`, so stale
 * serving is explicit here: past `ttlMs` an entry is no longer an answer, but it
 * is kept until `maxStaleAgeMs` and handed out only when the refresh reports a
 * transient failure. An answer from the source itself replaces or drops it.
 */

export interface CacheApiLike {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
  delete?(request: Request): Promise<boolean>;
}

export interface CacheOptions {
  readonly ttlMs: number;
  /** Oldest total age a copy may be served at when a refresh fails (default 0: never stale). */
  readonly maxStaleAgeMs?: number;
  readonly now: () => number;
  /** Tests may pass `null` to force the in-isolate fallback. */
  readonly cacheApi?: CacheApiLike | null;
  /** Maximum entries retained in the per-isolate fallback Map (default 512). */
  readonly maxMemoryEntries?: number;
  /** Maximum cumulative body bytes retained in the per-isolate Map (default 16 MiB). */
  readonly maxMemoryBytes?: number;
}

export interface BufferedResponse {
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly body: Uint8Array;
  readonly cacheable: boolean;
  /** The source refused or failed in a way that usually clears; an older copy may answer instead. */
  readonly transient?: boolean;
  /** The source itself answered, so an older copy no longer speaks for it. */
  readonly answered?: boolean;
}

export interface CachedResponse extends BufferedResponse {
  /** Set when an expired copy answers for a failed refresh. */
  readonly staleAgeMs?: number;
}

interface CacheEntry extends BufferedResponse {
  /** Fresh until this time. */
  readonly expiresAt: number;
  /** Usable after a failed refresh until this time; never before `expiresAt`. */
  readonly staleUntil: number;
}

export interface CacheStats {
  readonly ttlMs: number;
  readonly enabled: boolean;
  readonly hits: number;
  readonly misses: number;
  readonly coalesced: number;
  readonly stores: number;
  readonly maxStaleAgeMs: number;
  readonly staleServed: number;
  readonly inFlight: number;
}

const DEFAULT_MAX_MEMORY_ENTRIES = 512;
const DEFAULT_MAX_MEMORY_BYTES = 16 * 1024 * 1024;
const SAFE_CACHE_HEADERS = [
  'content-type',
  'content-length',
  'etag',
  'last-modified',
  'cache-control',
];
const EXPIRES_HEADER = 'x-gateway-cache-expires-at';
const STALE_UNTIL_HEADER = 'x-gateway-cache-stale-until';
const ORIGINAL_CACHE_CONTROL_HEADER = 'x-gateway-cache-original-control';

/** RFC 9111 §4.2.4: these directives forbid answering with an expired copy. */
function forbidsStale(headers: Readonly<Record<string, string>>): boolean {
  return /\b(?:must-revalidate|proxy-revalidate|no-cache)\b/i.test(headers['cache-control'] ?? '');
}

function defaultCacheApi(): CacheApiLike | undefined {
  const container = (globalThis as { caches?: { default?: CacheApiLike } }).caches;
  return container?.default;
}

export interface CacheKeyInput {
  readonly providerId: string;
  readonly version: string;
  readonly digest: string;
  readonly operation: string;
  readonly url: string;
  readonly referer?: string;
}

function buildCacheKey(namespace: 'metadata' | 'cover', input: CacheKeyInput): string {
  const encoded = (value: string): string => encodeURIComponent(value);
  const refererSuffix =
    input.referer !== undefined && input.referer.length > 0
      ? `&referer=${encoded(input.referer)}`
      : '';
  return (
    `https://gateway-cache.internal/${namespace}/${encoded(input.providerId)}/` +
    `${encoded(input.version)}/${encoded(input.digest)}/${encoded(input.operation)}` +
    `?url=${encoded(input.url)}${refererSuffix}`
  );
}

export function metadataCacheKey(input: CacheKeyInput): string {
  return buildCacheKey('metadata', input);
}

export function coverCacheKey(input: CacheKeyInput): string {
  return buildCacheKey('cover', input);
}

export function createMetadataCache(options: CacheOptions) {
  const now = options.now;
  const ttlMs = Math.max(0, options.ttlMs);
  const maxStaleAgeMs = Math.max(0, options.maxStaleAgeMs ?? 0);
  const enabled = ttlMs > 0;
  const maxMemoryEntries = Math.max(1, options.maxMemoryEntries ?? DEFAULT_MAX_MEMORY_ENTRIES);
  const maxMemoryBytes = Math.max(1, options.maxMemoryBytes ?? DEFAULT_MAX_MEMORY_BYTES);
  const memory = new Map<string, CacheEntry>();
  let memoryBytes = 0;
  const inFlight = new Map<string, Promise<CachedResponse>>();
  const stats = { hits: 0, misses: 0, coalesced: 0, stores: 0, staleServed: 0 };

  function api(): CacheApiLike | undefined {
    if (options.cacheApi === null) return undefined;
    if (options.cacheApi !== undefined) return options.cacheApi;
    return defaultCacheApi();
  }

  function memoryDelete(key: string): void {
    const existing = memory.get(key);
    if (existing === undefined) return;
    memory.delete(key);
    memoryBytes = Math.max(0, memoryBytes - existing.body.byteLength);
  }

  function memoryGet(key: string, current: number): CacheEntry | undefined {
    const entry = memory.get(key);
    if (entry === undefined) return undefined;
    if (entry.staleUntil <= current) {
      memoryDelete(key);
      return undefined;
    }
    return entry;
  }

  function memorySet(key: string, entry: CacheEntry): void {
    memoryDelete(key);
    if (entry.body.byteLength > maxMemoryBytes) return;
    if (memory.size >= maxMemoryEntries || memoryBytes + entry.body.byteLength > maxMemoryBytes) {
      const current = now();
      for (const [candidateKey, candidate] of memory) {
        if (candidate.staleUntil <= current) memoryDelete(candidateKey);
      }
      while (
        memory.size >= maxMemoryEntries ||
        memoryBytes + entry.body.byteLength > maxMemoryBytes
      ) {
        const oldest = memory.keys().next().value;
        if (oldest === undefined) break;
        memoryDelete(oldest);
      }
    }
    memory.set(key, entry);
    memoryBytes += entry.body.byteLength;
  }

  async function apiDelete(key: string): Promise<void> {
    try {
      await api()?.delete?.(new Request(key, { method: 'GET' }));
    } catch {
      // Best effort: a copy that outlives this still expires on its own.
    }
  }

  async function apiGet(key: string, current: number): Promise<CacheEntry | undefined> {
    const cache = api();
    if (cache === undefined) return undefined;
    let hit: Response | undefined;
    try {
      hit = await cache.match(new Request(key, { method: 'GET' }));
    } catch {
      return undefined;
    }
    if (hit === undefined) return undefined;
    const expiresAt = Number(hit.headers.get(EXPIRES_HEADER) ?? Number.NaN);
    // A copy stored before stale serving existed has no second horizon: fresh use only.
    const staleUntil = Number(hit.headers.get(STALE_UNTIL_HEADER) ?? expiresAt);
    if (!Number.isFinite(expiresAt) || !Number.isFinite(staleUntil) || staleUntil <= current) {
      await hit.body?.cancel().catch(() => undefined);
      await apiDelete(key);
      return undefined;
    }
    let body: Uint8Array;
    try {
      body = new Uint8Array(await hit.arrayBuffer());
    } catch {
      return undefined;
    }
    const headers: Record<string, string> = {};
    for (const name of SAFE_CACHE_HEADERS) {
      const original = hit.headers.get(name);
      if (original === null) continue;
      if (name === 'cache-control') continue;
      headers[name] = original;
    }
    const originalControl = hit.headers.get(ORIGINAL_CACHE_CONTROL_HEADER);
    if (originalControl !== null && originalControl.length > 0) {
      headers['cache-control'] = originalControl;
    }
    return { status: hit.status, headers, body, cacheable: true, expiresAt, staleUntil };
  }

  async function store(key: string, outcome: BufferedResponse): Promise<void> {
    const current = now();
    const expiresAt = current + ttlMs;
    const staleUntil = forbidsStale(outcome.headers)
      ? expiresAt
      : Math.max(expiresAt, current + maxStaleAgeMs);
    const entry: CacheEntry = { ...outcome, expiresAt, staleUntil };
    memorySet(key, entry);
    stats.stores += 1;
    const cache = api();
    if (cache === undefined) return;
    const headers = new Headers();
    let originalControl: string | undefined;
    for (const name of SAFE_CACHE_HEADERS) {
      const value = outcome.headers[name];
      if (value === undefined) continue;
      if (name === 'cache-control') {
        originalControl = value;
        continue;
      }
      headers.set(name, value);
    }
    const ttlSeconds = Math.max(1, Math.ceil((staleUntil - current) / 1000));
    headers.set('cache-control', `public, max-age=${ttlSeconds}`);
    headers.set(EXPIRES_HEADER, String(expiresAt));
    headers.set(STALE_UNTIL_HEADER, String(staleUntil));
    if (originalControl !== undefined) {
      headers.set(ORIGINAL_CACHE_CONTROL_HEADER, originalControl);
    }
    try {
      await cache.put(
        new Request(key, { method: 'GET' }),
        new Response(outcome.body.slice(), { status: outcome.status, headers }),
      );
    } catch {
      // Cache API unavailable/at quota: the in-isolate TTL Map still serves.
    }
  }

  /** The newest usable copy, fresh or expired; another isolate may have refreshed the shared one. */
  async function lookupEntry(key: string): Promise<CacheEntry | undefined> {
    const current = now();
    const local = memoryGet(key, current);
    if (local !== undefined && local.expiresAt > current) return local;
    const shared = await apiGet(key, current);
    // A refresh may have finished during that read, so compare with what is held now.
    const held = memoryGet(key, now());
    if (shared === undefined || (held !== undefined && held.expiresAt >= shared.expiresAt)) {
      return held;
    }
    memorySet(key, shared);
    return shared;
  }

  async function refresh(
    key: string,
    expired: CacheEntry | undefined,
    producer: (hasStale: boolean) => Promise<BufferedResponse>,
  ): Promise<CachedResponse> {
    const outcome = await producer(expired !== undefined);
    if (outcome.cacheable) {
      await store(key, outcome);
      return outcome;
    }
    if (expired === undefined) return outcome;
    if (outcome.answered === true) {
      // Gone, refused or now private.
      memoryDelete(key);
      await apiDelete(key);
    }
    if (outcome.transient !== true) return outcome;
    const current = now();
    if (expired.staleUntil <= current) return outcome;
    stats.staleServed += 1;
    return { ...expired, staleAgeMs: Math.max(0, current - (expired.expiresAt - ttlMs)) };
  }

  return {
    enabled,
    ttlMs,
    maxStaleAgeMs,
    stats(): CacheStats {
      return {
        ttlMs,
        enabled,
        hits: stats.hits,
        misses: stats.misses,
        coalesced: stats.coalesced,
        stores: stats.stores,
        maxStaleAgeMs,
        staleServed: stats.staleServed,
        inFlight: inFlight.size,
      };
    },
    /**
     * A fresh copy, or the producer's answer. `producer` learns whether an expired copy
     * stands by, so it can give up on a slow source while the client is still waiting.
     */
    async getOrFetch(
      key: string,
      producer: (hasStale: boolean) => Promise<BufferedResponse>,
    ): Promise<CachedResponse> {
      if (!enabled) {
        stats.misses += 1;
        return producer(false);
      }
      const found = await lookupEntry(key);
      if (found !== undefined && found.expiresAt > now()) {
        stats.hits += 1;
        return found;
      }
      const inflight = inFlight.get(key);
      if (inflight !== undefined) {
        stats.coalesced += 1;
        return inflight;
      }
      stats.misses += 1;
      const promise = Promise.resolve()
        .then(() => refresh(key, found, producer))
        .finally(() => {
          inFlight.delete(key);
        });
      inFlight.set(key, promise);
      return promise;
    },
    async clear(): Promise<void> {
      const keys = [...memory.keys()];
      memory.clear();
      memoryBytes = 0;
      inFlight.clear();
      for (const key of keys) await apiDelete(key);
    },
  };
}

export type MetadataCache = ReturnType<typeof createMetadataCache>;
