import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import {
  singleDeclaredLanguage,
  UNKNOWN_LANGUAGE_TAG,
  type MangaId,
  type ProviderMappingId,
} from '@app/shared';
import type { AppDrizzleDb } from './adapter.js';
import { getLibraryUnreadCounts } from './library-unread.js';
import { readIdChunks } from './read-id-chunks.js';
import { chapters, installedExtensions, libraryEntries, mangaProviderMappings } from './schema.js';
import { withTransaction } from './transactions.js';

function manifestSingleLanguage(manifestJson: unknown): string | undefined {
  if (manifestJson === null || typeof manifestJson !== 'object' || !('languages' in manifestJson)) {
    return undefined;
  }
  const languages = (manifestJson as { readonly languages?: unknown }).languages;
  return Array.isArray(languages) ? singleDeclaredLanguage(languages) : undefined;
}

function singleLanguageByProvider(db: AppDrizzleDb): Map<string, string> {
  const rows = db
    .select({ id: installedExtensions.id, manifestJson: installedExtensions.manifestJson })
    .from(installedExtensions)
    .all();
  const map = new Map<string, string>();
  for (const row of rows) {
    const single = manifestSingleLanguage(row.manifestJson);
    if (single !== undefined) map.set(row.id, single);
  }
  return map;
}

export function singleLanguageForProviderSync(
  db: AppDrizzleDb,
  providerId: string | null | undefined,
  cache?: Map<string, string | undefined>,
): string | undefined {
  if (providerId === null || providerId === undefined || providerId === '') return undefined;
  if (cache?.has(providerId)) return cache.get(providerId);
  const row = db
    .select({ manifestJson: installedExtensions.manifestJson })
    .from(installedExtensions)
    .where(eq(installedExtensions.id, providerId))
    .get();
  const single = manifestSingleLanguage(row?.manifestJson);
  cache?.set(providerId, single);
  return single;
}

export function resolveChapterLanguageForProviderSync(
  db: AppDrizzleDb,
  language: string,
  providerId: string | null | undefined,
  providerMappingId: string,
  providerLangCache?: Map<string, string | undefined>,
  mappingProviderCache?: Map<string, string | undefined>,
): string {
  if (language !== UNKNOWN_LANGUAGE_TAG) return language;
  let resolvedProviderId =
    providerId !== null && providerId !== undefined && providerId !== '' ? providerId : undefined;
  if (resolvedProviderId === undefined) {
    if (mappingProviderCache?.has(providerMappingId)) {
      resolvedProviderId = mappingProviderCache.get(providerMappingId);
    } else {
      resolvedProviderId = db
        .select({ providerId: mangaProviderMappings.providerId })
        .from(mangaProviderMappings)
        .where(eq(mangaProviderMappings.id, providerMappingId))
        .get()?.providerId;
      mappingProviderCache?.set(providerMappingId, resolvedProviderId);
    }
  }
  return singleLanguageForProviderSync(db, resolvedProviderId, providerLangCache) ?? language;
}

export function singleLanguageByMappingForManga(
  db: AppDrizzleDb,
  mangaId: MangaId,
  providerMappingId?: ProviderMappingId,
): Map<string, string> {
  const byProvider = singleLanguageByProvider(db);
  if (byProvider.size === 0) return new Map();
  const where =
    providerMappingId === undefined
      ? eq(mangaProviderMappings.mangaId, mangaId)
      : and(
          eq(mangaProviderMappings.mangaId, mangaId),
          eq(mangaProviderMappings.id, providerMappingId),
        );
  const mappings = db
    .select({ id: mangaProviderMappings.id, providerId: mangaProviderMappings.providerId })
    .from(mangaProviderMappings)
    .where(where)
    .all();
  const byMapping = new Map<string, string>();
  for (const mapping of mappings) {
    const lang = byProvider.get(mapping.providerId);
    if (lang !== undefined) byMapping.set(mapping.id, lang);
  }
  return byMapping;
}

/**
 * Upgrades stored `'und'` chapter rows belonging to installed single-language
 * providers to their provider's single declared canonical language, and updates
 * affected library entries' unread counts. Idempotent and write-free when no
 * matching `'und'` row exists.
 */
export function backfillSingleLanguageChapters(db: AppDrizzleDb): number {
  const tables = db.all(
    sql`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('chapters', 'installed_extensions', 'manga_provider_mappings', 'library_entries')`,
  );
  if (tables.length < 4) return 0;
  const byProvider = singleLanguageByProvider(db);
  if (byProvider.size === 0) return 0;
  const hasUnknown = db
    .select({ id: chapters.id })
    .from(chapters)
    .where(eq(chapters.language, UNKNOWN_LANGUAGE_TAG))
    .limit(1)
    .get();
  if (hasUnknown === undefined) return 0;
  return withTransaction(db, (tx) => {
    let updated = 0;
    const affectedMangaIds = new Set<string>();
    for (const [providerId, language] of byProvider) {
      const mappingIds = tx
        .select({ id: mangaProviderMappings.id })
        .from(mangaProviderMappings)
        .where(eq(mangaProviderMappings.providerId, providerId))
        .all()
        .map((row) => row.id);
      const ownerCondition =
        mappingIds.length > 0
          ? or(
              eq(chapters.providerId, providerId),
              and(
                or(isNull(chapters.providerId), eq(chapters.providerId, '')),
                inArray(chapters.providerMappingId, mappingIds),
              ),
            )
          : eq(chapters.providerId, providerId);
      const rows = tx
        .update(chapters)
        .set({ language })
        .where(and(eq(chapters.language, UNKNOWN_LANGUAGE_TAG), ownerCondition))
        .returning({ mangaId: chapters.mangaId })
        .all();
      updated += rows.length;
      for (const row of rows) affectedMangaIds.add(row.mangaId);
    }
    if (affectedMangaIds.size > 0) {
      const entries = readIdChunks([...affectedMangaIds], (chunk) =>
        tx
          .select({
            id: libraryEntries.id,
            mangaId: libraryEntries.mangaId,
            activeProviderMappingId: libraryEntries.activeProviderMappingId,
            unreadCount: libraryEntries.unreadCount,
          })
          .from(libraryEntries)
          .where(inArray(libraryEntries.mangaId, chunk))
          .all(),
      );
      if (entries.length > 0) {
        const counts = getLibraryUnreadCounts(tx, entries);
        for (const entry of entries) {
          const count = counts.get(entry.id);
          if (count === undefined || count.unreadCount === entry.unreadCount) continue;
          tx.update(libraryEntries)
            .set({ unreadCount: count.unreadCount })
            .where(eq(libraryEntries.id, entry.id))
            .run();
        }
      }
    }
    return updated;
  });
}
