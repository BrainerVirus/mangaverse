export const COVER_CACHE_KIND = 'cover' as const;
export const PAGE_CACHE_KIND = 'page' as const;

export const CACHE_RETENTION_READ = 'read' as const;
export const CACHE_RETENTION_NORMAL = 'normal' as const;
/** Explicitly downloaded pages: never evicted, and never downgraded to `read`. */
export const CACHE_RETENTION_DOWNLOAD = 'download' as const;

export type CacheRetention =
  | typeof CACHE_RETENTION_NORMAL
  | typeof CACHE_RETENTION_READ
  | typeof CACHE_RETENTION_DOWNLOAD;

export function isCacheBlobKey(key: string): boolean {
  return key.startsWith(`${COVER_CACHE_KIND}:`) || key.startsWith(`${PAGE_CACHE_KIND}:`);
}

export function buildCoverBlobKey(providerId: string, mangaId: string): string {
  return `cover:${providerId}:${mangaId}`;
}

export function buildCoverCacheEntryId(providerId: string, mangaId: string): string {
  return buildCoverBlobKey(providerId, mangaId);
}

/**
 * The cache identity of a title's large cover. A cover row holds one URL per title, so a large
 * cover under the title's own id would evict the card cover, and the next card would evict it
 * back. Under its own id it is one more cover row, and eviction treats it like any other.
 */
export function largeCoverCacheId(mangaId: string): string {
  return `${mangaId}:large`;
}

/** On desktop a cover is a page-store file too: main writes it and returns `page://`. */
export function buildCoverPageKey(providerId: string, mangaId: string): string {
  return `page:cover:${providerId}:${mangaId}`;
}

export function buildPageBlobKey(
  providerId: string,
  mangaId: string,
  chapterId: string,
  pageIndex: number,
): string {
  return `page:${providerId}:${mangaId}:${chapterId}:${pageIndex}`;
}

export function buildPageCacheEntryId(
  providerId: string,
  mangaId: string,
  chapterId: string,
  pageIndex: number,
): string {
  return buildPageBlobKey(providerId, mangaId, chapterId, pageIndex);
}

export function formatCacheBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function megabytesToBytes(megabytes: number): number {
  return Math.round(megabytes * 1024 * 1024);
}

export function bytesToMegabytes(bytes: number): number {
  return Math.round((bytes / (1024 * 1024)) * 10) / 10;
}
