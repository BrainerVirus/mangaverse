import type {
  BackupDocumentV5,
  BackupMetadata,
  BackupProviderSnapshot,
  BackupSettingsSnapshot,
  ExtensionSourceReference,
} from '@app/shared';
import {
  BACKUP_SCHEMA_VERSION,
  normalizeChapterLanguage,
  shareableAppSettings,
  storedProviderContentSelection,
  toChapterId,
  toExtensionSourceReference,
  toMangaId,
  toProviderId,
  toProviderMappingId,
  validateReaderSettings,
} from '@app/shared';
import type { AppDrizzleDb } from '../adapter.js';
import { chapters, providerSettings } from '../schema.js';
import { listMangaIdentities } from '../repositories/identities.js';
import { listInstalledExtensions } from '../repositories/extensions.js';
import { listLibraryCategories, listLibraryEntries } from '../repositories/library.js';
import { listLibraryViews } from '../repositories/library-views.js';
import { listReleaseBaselines, listReleaseEvents } from '../repositories/release-events.js';
import { listMigrationHistory } from '../repositories/migration-history.js';
import { listChapterReadStates, listReadingHistory } from '../repositories/read-state.js';
import { getAppSettings, getReaderSettings, getThemeSettings } from '../repositories/settings.js';
import { listThemeDefinitions } from '../repositories/themes.js';

export async function exportBackupDocumentV1(
  db: AppDrizzleDb,
  metadata: BackupMetadata,
): Promise<BackupDocumentV5> {
  const [
    library,
    mangaIdentities,
    installedExtensions,
    readerSettings,
    appSettings,
    themeSettings,
    themes,
    categories,
    chapterReadStates,
    readingHistory,
    migrationHistory,
    savedViews,
    releaseEvents,
    releaseBaselines,
  ] = await Promise.all([
    listLibraryEntries(db),
    listMangaIdentities(db),
    listInstalledExtensions(db),
    getReaderSettings(db),
    getAppSettings(db),
    getThemeSettings(db),
    listThemeDefinitions(db),
    listLibraryCategories(db),
    listChapterReadStates(db),
    listReadingHistory(db),
    listMigrationHistory(db, undefined),
    listLibraryViews(db),
    listReleaseEvents(db),
    listReleaseBaselines(db),
  ]);

  const normalizedReaderSettings = validateReaderSettings(readerSettings);
  const readerSettingsOut = normalizedReaderSettings.ok
    ? normalizedReaderSettings.value
    : readerSettings;

  const providerRows = db.select().from(providerSettings).all();
  const providerSnapshots: BackupProviderSnapshot[] = providerRows
    .map((row) => {
      const contentSelection = storedProviderContentSelection(row.settingsJson);
      return contentSelection === undefined
        ? undefined
        : {
            providerId: toProviderId(row.providerId),
            contentSelection,
          };
    })
    .filter((snapshot): snapshot is BackupProviderSnapshot => snapshot !== undefined)
    .sort((a, b) => (a.providerId < b.providerId ? -1 : a.providerId > b.providerId ? 1 : 0));

  const providerSettingsOut: BackupSettingsSnapshot = { providerSnapshots };
  // Export-device annotations for preview only: restore never persists these.
  const sourceReferences: ExtensionSourceReference[] = installedExtensions
    .map(toExtensionSourceReference)
    .sort((a, b) => (a.providerId < b.providerId ? -1 : a.providerId > b.providerId ? 1 : 0));

  const chapterRows = db
    .select()
    .from(chapters)
    .orderBy(chapters.mangaId, chapters.chapterIndex, chapters.id)
    .all();

  return {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    metadata,
    library,
    mangaIdentities,
    sourceReferences,
    readerSettings: readerSettingsOut,
    providerSettings: providerSettingsOut,
    themeSettings,
    themes,
    appSettings: shareableAppSettings(appSettings),
    categories,
    chapters: chapterRows.map((row) => ({
      id: toChapterId(row.id),
      mangaId: toMangaId(row.mangaId),
      providerMappingId: toProviderMappingId(row.providerMappingId),
      ...(row.providerId !== null && row.providerId !== undefined && row.providerId !== ''
        ? { providerId: toProviderId(row.providerId) }
        : {}),
      providerChapterId:
        row.providerChapterId !== null &&
        row.providerChapterId !== undefined &&
        row.providerChapterId !== ''
          ? row.providerChapterId
          : null,
      releaseId:
        row.releaseId !== null && row.releaseId !== undefined && row.releaseId !== ''
          ? row.releaseId
          : null,
      language: normalizeChapterLanguage(row.language),
      title: row.title,
      index: row.chapterIndex,
      ...(row.volume !== null && row.volume !== undefined && row.volume !== ''
        ? { volume: row.volume }
        : {}),
      ...(row.publishedAt !== null && row.publishedAt !== undefined && row.publishedAt !== ''
        ? { publishedAt: row.publishedAt }
        : {}),
      ...(row.createdAt !== null && row.createdAt !== undefined && row.createdAt !== ''
        ? { createdAt: row.createdAt }
        : {}),
      ...(row.updatedAt !== null && row.updatedAt !== undefined && row.updatedAt !== ''
        ? { updatedAt: row.updatedAt }
        : {}),
    })),
    chapterReadStates,
    readingHistory,
    // Titles are resolved from the restored identity; the history table stores ids only.
    migrationHistory: migrationHistory.map(
      ({
        canonicalTitle: _title,
        previousDefaultMappingId,
        previousActiveMappingId,
        ...entry
      }) => ({
        ...entry,
        mangaId: toMangaId(entry.mangaId),
        sourceProviderId: toProviderId(entry.sourceProviderId),
        targetProviderId: toProviderId(entry.targetProviderId),
        ...(previousDefaultMappingId !== undefined
          ? { previousDefaultMappingId: toProviderMappingId(previousDefaultMappingId) }
          : {}),
        ...(previousActiveMappingId !== undefined
          ? { previousActiveMappingId: toProviderMappingId(previousActiveMappingId) }
          : {}),
      }),
    ),
    savedViews,
    releaseEvents,
    releaseBaselines,
  };
}
