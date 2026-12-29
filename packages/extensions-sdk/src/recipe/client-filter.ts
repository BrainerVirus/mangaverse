import type { ProviderSearchResult, ProviderSearchResultItem } from '../contract-types.js';
import {
  RECIPE_LIMITS,
  type RecipeClientFilterField,
  type RecipeClientFilterMatchMode,
  type RecipeOperationName,
} from './constants.js';

/**
 * Normalizes text for accent-, case- and punctuation-insensitive client-side
 * catalog search. Strips Latin combining diacritics (U+0300–U+036F) after NFD
 * decomposition so Spanish/European accents ("acción" ↔ "accion") match cleanly
 * while preserving CJK/kana characters (e.g. Japanese dakuten).
 */
export function normalizeFilterText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * Secondary normalization used only when a non-empty query contains solely
 * punctuation/symbols, so searching `"!!!"` matches titles containing `"!!!"`
 * instead of collapsing to an empty query and dumping the whole catalog.
 */
function normalizeFilterFallbackText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export interface IndexedCatalogEntry {
  readonly item: ProviderSearchResultItem;
  readonly originalIndex: number;
  readonly title: string;
  readonly titleFallback: string;
  readonly altTitles: readonly string[];
  readonly altTitlesFallback: readonly string[];
  readonly description: string | undefined;
  readonly descriptionFallback: string | undefined;
}

export function indexCatalogEntry(
  item: ProviderSearchResultItem,
  originalIndex: number,
  altTitles: readonly string[],
): IndexedCatalogEntry {
  const normalizedAlts: string[] = [];
  const fallbackAlts: string[] = [];
  for (const alt of altTitles) {
    const normalized = normalizeFilterText(alt);
    if (normalized.length > 0) normalizedAlts.push(normalized);
    const fallback = normalizeFilterFallbackText(alt);
    if (fallback.length > 0) fallbackAlts.push(fallback);
  }
  return {
    item,
    originalIndex,
    title: normalizeFilterText(item.title),
    titleFallback: normalizeFilterFallbackText(item.title),
    altTitles: normalizedAlts,
    altTitlesFallback: fallbackAlts,
    description: item.description !== undefined ? normalizeFilterText(item.description) : undefined,
    descriptionFallback:
      item.description !== undefined ? normalizeFilterFallbackText(item.description) : undefined,
  };
}

export interface ClientFilterQueryOptions {
  readonly query: string;
  readonly offset: number;
  readonly limit: number;
  readonly fields: readonly RecipeClientFilterField[];
  readonly match: RecipeClientFilterMatchMode;
}

function rankCatalogEntry(
  entry: IndexedCatalogEntry,
  effectiveQuery: string,
  tokens: readonly string[],
  useFallback: boolean,
  match: RecipeClientFilterMatchMode,
  hasTitle: boolean,
  hasAltTitles: boolean,
  hasDescription: boolean,
): number | undefined {
  const title = useFallback ? entry.titleFallback : entry.title;
  const alts = useFallback ? entry.altTitlesFallback : entry.altTitles;
  const desc = useFallback ? entry.descriptionFallback : entry.description;

  if (hasTitle && title === effectiveQuery) return 0;
  if (hasTitle && title.startsWith(effectiveQuery)) return 1;
  if (hasAltTitles && alts.some((alt) => alt === effectiveQuery)) return 2;
  if (hasAltTitles && alts.some((alt) => alt.startsWith(effectiveQuery))) return 3;
  if (hasTitle && title.includes(effectiveQuery)) return 4;

  if (match === 'tokens' && hasTitle && tokens.length > 0) {
    if (tokens.every((token) => title.includes(token))) return 5;
  }

  if (hasAltTitles && alts.some((alt) => alt.includes(effectiveQuery))) return 6;

  if (match === 'tokens' && hasAltTitles && tokens.length > 0) {
    if (alts.some((alt) => tokens.every((token) => alt.includes(token)))) return 7;
  }

  if (hasDescription && desc !== undefined && desc.includes(effectiveQuery)) return 8;

  if (match === 'tokens' && tokens.length > 0) {
    const allMatchAcrossFields = tokens.every(
      (token) =>
        (hasTitle && title.includes(token)) ||
        (hasAltTitles && alts.some((alt) => alt.includes(token))) ||
        (hasDescription && desc !== undefined && desc.includes(token)),
    );
    if (allMatchAcrossFields) return 9;
  }

  return undefined;
}

/**
 * Applies declarative client-side filtering, deterministic relevance ranking
 * (exact title > prefix title > exact/prefix altTitle > substring/token matches,
 * tie-broken by catalog order) and local pagination over an indexed catalog.
 */
export function filterAndPaginateCatalog(
  entries: readonly IndexedCatalogEntry[],
  options: ClientFilterQueryOptions,
): ProviderSearchResult {
  const { offset, limit, fields, match } = options;
  const trimmed = options.query.trim();
  if (trimmed.length === 0) {
    const page = entries.slice(offset, offset + limit);
    return {
      items: page.map((entry) => entry.item),
      hasMore: offset + page.length < entries.length,
    };
  }

  const normalizedQuery = normalizeFilterText(trimmed);
  const useFallback = normalizedQuery.length === 0;
  const effectiveQuery = useFallback ? normalizeFilterFallbackText(trimmed) : normalizedQuery;
  if (effectiveQuery.length === 0) {
    return { items: [], hasMore: false };
  }
  const tokens =
    match === 'tokens'
      ? effectiveQuery.split(' ').filter(Boolean).slice(0, RECIPE_LIMITS.clientFilterMaxTokens)
      : [];
  const hasTitle = fields.includes('title');
  const hasAltTitles = fields.includes('altTitles');
  const hasDescription = fields.includes('description');

  const ranked: Array<{ readonly tier: number; readonly entry: IndexedCatalogEntry }> = [];
  for (const entry of entries) {
    const tier = rankCatalogEntry(
      entry,
      effectiveQuery,
      tokens,
      useFallback,
      match,
      hasTitle,
      hasAltTitles,
      hasDescription,
    );
    if (tier !== undefined) ranked.push({ tier, entry });
  }

  ranked.sort(
    (left, right) => left.tier - right.tier || left.entry.originalIndex - right.entry.originalIndex,
  );

  const page = ranked.slice(offset, offset + limit);
  return {
    items: page.map((entry) => entry.entry.item),
    hasMore: offset + page.length < ranked.length,
  };
}

interface CatalogCacheRecord {
  readonly providerId: string;
  readonly entries: readonly IndexedCatalogEntry[];
  readonly expiresAt: number;
}

export interface RecipeCatalogCacheOptions {
  readonly maxEntries?: number;
  readonly maxTotalItems?: number;
}

/**
 * Bounded in-memory LRU+TTL cache of parsed static catalog indexes.
 * Keyed by `(providerId, operationName, resolvedRequestUrl, recipeFingerprint)`.
 */
export interface RecipeCatalogCache {
  get(key: string, nowMs: number): readonly IndexedCatalogEntry[] | undefined;
  set(
    key: string,
    providerId: string,
    entries: readonly IndexedCatalogEntry[],
    expiresAt: number,
    nowMs: number,
  ): void;
  evictProvider(providerId: string): void;
  clear(): void;
  size(): number;
}

export function buildCatalogCacheKey(
  providerId: string,
  operation: RecipeOperationName,
  resolvedRequestUrl: string,
  recipeFingerprint: string,
): string {
  return JSON.stringify([providerId, operation, resolvedRequestUrl, recipeFingerprint]);
}

export function createRecipeCatalogCache(
  options: RecipeCatalogCacheOptions = {},
): RecipeCatalogCache {
  const maxEntries = Math.max(
    1,
    Math.floor(options.maxEntries ?? RECIPE_LIMITS.catalogCacheEntries),
  );
  const maxTotalItems = Math.max(
    1,
    Math.floor(options.maxTotalItems ?? RECIPE_LIMITS.catalogCacheTotalItems),
  );
  const store = new Map<string, CatalogCacheRecord>();
  let totalItems = 0;

  const removeKey = (key: string): void => {
    const existing = store.get(key);
    if (existing === undefined) return;
    store.delete(key);
    totalItems = Math.max(0, totalItems - existing.entries.length);
  };

  const pruneExpired = (nowMs: number): void => {
    for (const [key, record] of store) {
      if (nowMs >= record.expiresAt) removeKey(key);
    }
  };

  return {
    get(key: string, nowMs: number): readonly IndexedCatalogEntry[] | undefined {
      const record = store.get(key);
      if (record === undefined) return undefined;
      if (nowMs >= record.expiresAt) {
        removeKey(key);
        return undefined;
      }
      // Refresh LRU recency.
      store.delete(key);
      store.set(key, record);
      return record.entries;
    },
    set(
      key: string,
      providerId: string,
      entries: readonly IndexedCatalogEntry[],
      expiresAt: number,
      nowMs: number,
    ): void {
      if (nowMs >= expiresAt) return;
      pruneExpired(nowMs);
      removeKey(key);
      if (entries.length > maxTotalItems) return;
      while (store.size >= maxEntries || totalItems + entries.length > maxTotalItems) {
        const oldest = store.keys().next();
        if (oldest.done === true) break;
        removeKey(oldest.value);
      }
      store.set(key, { providerId, entries, expiresAt });
      totalItems += entries.length;
    },
    evictProvider(providerId: string): void {
      for (const [key, record] of [...store]) {
        if (record.providerId === providerId) removeKey(key);
      }
    },
    clear(): void {
      store.clear();
      totalItems = 0;
    },
    size(): number {
      return store.size;
    },
  };
}

/** Shared default bounded cache for direct `runRecipeOperation` callers without an injected cache. */
export const defaultRecipeCatalogCache: RecipeCatalogCache = createRecipeCatalogCache();

/** Clears the shared default catalog cache (useful for deterministic test isolation). */
export function clearRecipeCatalogCache(): void {
  defaultRecipeCatalogCache.clear();
}
