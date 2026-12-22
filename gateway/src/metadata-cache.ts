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
 */

export interface CacheApiLike {
  match(request: Request): Promise<Response | undefined>;
  put(request: Request, response: Response): Promise<void>;
  delete?(request: Request): Promise<boolean>;
}

export interface CacheOptions {
  readonly ttlMs: number;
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
}

interface CacheEntry extends BufferedResponse {
  readonly expiresAt: number;
}

export interface CacheStats {
  readonly ttlMs: number;
  readonly enabled: boolean;
  readonly hits: number;
  readonly misses: number;
  readonly coalesced: number;
  readonly stores: number;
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
const ORIGINAL_CACHE_CONTROL_HEADER = 'x-gateway-cache-original-control';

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
}

function buildCacheKey(namespace: 'metadata' | 'cover', input: CacheKeyInput): string {
  const encoded = (value: string): string => encodeURIComponent(value);
  return (
    `https://gateway-cache.internal/${namespace}/${encoded(input.providerId)}/` +
    `${encoded(input.version)}/${encoded(input.digest)}/${encoded(input.operation)}` +
    `?url=${encoded(input.url)}`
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
  const enabled = ttlMs > 0;
  const maxMemoryEntries = Math.max(1, options.maxMemoryEntries ?? DEFAULT_MAX_MEMORY_ENTRIES);
  const maxMemoryBytes = Math.max(1, options.maxMemoryBytes ?? DEFAULT_MAX_MEMORY_BYTES);
  const memory = new Map<string, CacheEntry>();
  let memoryBytes = 0;
  const inFlight = new Map<string, Promise<BufferedResponse>>();
  const stats = { hits: 0, misses: 0, coalesced: 0, stores: 0 };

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
    if (entry.expiresAt <= current) {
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
        if (candidate.expiresAt <= current) memoryDelete(candidateKey);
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

  async function apiGet(key: string, current: number): Promise<BufferedResponse | undefined> {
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
    if (!Number.isFinite(expiresAt) || expiresAt <= current) {
      await hit.body?.cancel().catch(() => undefined);
      try {
        await cache.delete?.(new Request(key, { method: 'GET' }));
      } catch {
        // Best-effort eviction of an expired entry.
      }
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
    const entry: CacheEntry = {
      status: hit.status,
      headers,
      body,
      cacheable: true,
      expiresAt,
    };
    memorySet(key, entry);
    return entry;
  }

  async function store(key: string, outcome: BufferedResponse, expiresAt: number): Promise<void> {
    const entry: CacheEntry = { ...outcome, expiresAt };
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
    const ttlSeconds = Math.max(1, Math.ceil(ttlMs / 1000));
    headers.set('cache-control', `public, max-age=${ttlSeconds}`);
    headers.set(EXPIRES_HEADER, String(expiresAt));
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

  async function lookupEntry(key: string): Promise<BufferedResponse | undefined> {
    if (!enabled) return undefined;
    const current = now();
    const memoryHit = memoryGet(key, current);
    if (memoryHit !== undefined) {
      stats.hits += 1;
      return memoryHit;
    }
    const apiHit = await apiGet(key, current);
    if (apiHit !== undefined) {
      stats.hits += 1;
      return apiHit;
    }
    const existing = inFlight.get(key);
    if (existing !== undefined) {
      stats.coalesced += 1;
      return existing;
    }
    return undefined;
  }

  return {
    enabled,
    ttlMs,
    stats(): CacheStats {
      return {
        ttlMs,
        enabled,
        hits: stats.hits,
        misses: stats.misses,
        coalesced: stats.coalesced,
        stores: stats.stores,
        inFlight: inFlight.size,
      };
    },
    async getOrFetch(
      key: string,
      producer: () => Promise<BufferedResponse>,
    ): Promise<BufferedResponse> {
      if (!enabled) {
        stats.misses += 1;
        return producer();
      }
      const hit = await lookupEntry(key);
      if (hit !== undefined) return hit;
      const inflight = inFlight.get(key);
      if (inflight !== undefined) {
        stats.coalesced += 1;
        return inflight;
      }
      stats.misses += 1;
      const promise = Promise.resolve()
        .then(producer)
        .then(async (outcome) => {
          if (outcome.cacheable) {
            await store(key, outcome, now() + ttlMs);
          }
          return outcome;
        })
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
      const cache = api();
      for (const key of keys) {
        try {
          await cache?.delete?.(new Request(key, { method: 'GET' }));
        } catch {
          // ignore
        }
      }
    },
  };
}

export type MetadataCache = ReturnType<typeof createMetadataCache>;
