import type { LocalDataHandle } from '@/data/local-data-handle';
import type { MigrationHistoryEntry } from '@/data/migration-repository';

import type { MigrationCandidate, MigrationProviderOption } from './types.js';

export async function fetchMigrationProviders(
  db: LocalDataHandle,
): Promise<MigrationProviderOption[]> {
  const { listInstalledExtensions } = await import('@/data/migration-repository');
  const installed = await listInstalledExtensions(db);
  return installed
    .filter((ext) => ext.enabled && ext.state === 'installed')
    .map((ext) => ({
      id: ext.manifest.id,
      name: ext.manifest.name,
      enabled: ext.enabled,
    }))
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function fetchMigrationCandidates(
  db: LocalDataHandle,
  sourceProviderId: string,
): Promise<MigrationCandidate[]> {
  const { listMigratableLibraryEntries } = await import('@/data/migration-repository');
  const entries = await listMigratableLibraryEntries(db, sourceProviderId);
  return entries.map((entry) => ({
    mangaId: entry.mangaId,
    canonicalTitle: entry.canonicalTitle,
    sourceProviderMangaId: entry.sourceProviderMangaId,
    sourceMappingId: entry.sourceMappingId,
    isDefaultProvider: entry.isDefaultProvider,
    isActiveProvider: entry.isActiveProvider,
  }));
}

/** Latest migrations, newest first, for the report and undo surface. */
export async function fetchMigrationHistory(
  db: LocalDataHandle,
  limit = 8,
): Promise<MigrationHistoryEntry[]> {
  const { listMigrationHistory } = await import('@/data/migration-repository');
  return listMigrationHistory(db, limit);
}
