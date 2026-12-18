import type { BackupRefusedSetting, BackupValidationIssue } from '@app/shared';
import { dedupeBackupLibrary, validateBackupDocument, toMangaId } from '@app/shared';
import type { AppDrizzleDb } from '../adapter.js';
import {
  categories,
  chapterReadState,
  chapters,
  libraryEntries,
  libraryViews,
  mangaIdentities,
  mangaProviderMappings,
  migrationHistory,
  readingHistory,
  releaseBaselines,
  releaseEvents,
  themes,
} from '../schema.js';
import { listInstalledExtensions } from '../repositories/extensions.js';
import { getMangaIdentity } from '../repositories/identities.js';

export type RestorePreviewSeverity = 'info' | 'warning' | 'error';

export interface RestorePreviewIssue {
  readonly code: string;
  readonly message: string;
  readonly severity: RestorePreviewSeverity;
  readonly details?: Readonly<Record<string, string | number | boolean | null>>;
}

export interface RestorePreviewCounts {
  readonly libraryEntries: number;
  readonly categories: number;
  readonly categoryMemberships: number;
  readonly chapters: number;
  readonly chapterReadStates: number;
  readonly readingHistory: number;
  readonly migrationHistory: number;
  readonly libraryViews: number;
  readonly releaseEvents: number;
  readonly releaseBaselines: number;
}

const EMPTY_COUNTS: RestorePreviewCounts = {
  libraryEntries: 0,
  categories: 0,
  categoryMemberships: 0,
  chapters: 0,
  chapterReadStates: 0,
  readingHistory: 0,
  migrationHistory: 0,
  libraryViews: 0,
  releaseEvents: 0,
  releaseBaselines: 0,
};

export interface RestorePreviewReport {
  readonly backupOk: boolean;
  readonly backupIssues: readonly BackupValidationIssue[];
  readonly previewIssues: readonly RestorePreviewIssue[];
  /** Null when the document did not validate. */
  readonly schemaVersion: number | null;
  readonly counts: RestorePreviewCounts;
  /** Settings fields present in the backup that restore refuses (typed, never silent). */
  readonly refusedSettings?: readonly BackupRefusedSetting[];
}

function add(
  issues: RestorePreviewIssue[],
  input: {
    readonly code: string;
    readonly message: string;
    readonly severity: RestorePreviewSeverity;
    readonly details?: RestorePreviewIssue['details'];
  },
): void {
  issues.push({
    code: input.code,
    message: input.message,
    severity: input.severity,
    ...(input.details !== undefined ? { details: input.details } : {}),
  });
}

/**
 * Validates a backup payload and compares it against the current local database **without mutating** data.
 */
export async function previewBackupRestore(
  db: AppDrizzleDb,
  input: unknown,
): Promise<RestorePreviewReport> {
  const validation = validateBackupDocument(input);
  if (!validation.ok) {
    return {
      backupOk: false,
      backupIssues: validation.issues,
      previewIssues: [],
      schemaVersion: null,
      counts: EMPTY_COUNTS,
      refusedSettings: validation.refusedSettings,
    };
  }

  const doc = validation.value;
  const schemaVersion = Number((input as { readonly schemaVersion?: unknown }).schemaVersion);
  const previewIssues: RestorePreviewIssue[] = [];

  for (const refused of validation.refusedSettings) {
    add(previewIssues, {
      code: 'restore.setting_field_refused',
      message: `Backup setting ${refused.path} is not eligible for restore and was refused.`,
      severity: 'warning',
      details: { path: refused.path, key: refused.key, reason: refused.reason },
    });
  }

  const remoteKey = (providerId: string, providerMangaId: string) =>
    `${providerId}::${providerMangaId}`;
  const seenRemotes = new Set<string>();
  const seenMappingIds = new Set<string>();
  for (const identity of doc.mangaIdentities) {
    for (const mapping of identity.providerMappings) {
      const key = remoteKey(mapping.providerId, mapping.providerMangaId);
      if (seenRemotes.has(key)) {
        add(previewIssues, {
          code: 'restore.duplicate_remote_mapping',
          message: 'Backup contains duplicate provider remote ids.',
          severity: 'error',
          details: { key },
        });
      }
      seenRemotes.add(key);
      // Mapping ids are primary keys: a duplicate only fails mid-transaction,
      // after the delete pass, unless the preview blocks it here.
      if (seenMappingIds.has(mapping.id)) {
        add(previewIssues, {
          code: 'restore.duplicate_mapping_id',
          message: 'Backup contains the same provider mapping id more than once.',
          severity: 'error',
          details: { mappingId: mapping.id, mangaId: identity.id },
        });
      }
      seenMappingIds.add(mapping.id);
    }
  }

  const dbMappings = db.select().from(mangaProviderMappings).all();
  const dbRemoteToMapping = new Map<string, (typeof dbMappings)[number]>();
  for (const row of dbMappings) {
    dbRemoteToMapping.set(remoteKey(row.providerId, row.providerMangaId), row);
  }

  for (const identity of doc.mangaIdentities) {
    for (const mapping of identity.providerMappings) {
      const key = remoteKey(mapping.providerId, mapping.providerMangaId);
      const dbMapping = dbRemoteToMapping.get(key);
      if (dbMapping !== undefined && dbMapping.mangaId !== identity.id) {
        add(previewIssues, {
          code: 'restore.remote_collision_with_db',
          message:
            'A backup provider remote id already exists in the local database under a different manga identity.',
          severity: 'warning',
          details: {
            providerId: mapping.providerId,
            providerMangaId: mapping.providerMangaId,
            backupMangaId: identity.id,
            dbMangaId: dbMapping.mangaId,
          },
        });
      }
    }
  }

  const identityIds = new Set<string>(doc.mangaIdentities.map((m) => m.id));
  const mappingIdsByManga = new Map<string, Set<string>>();
  for (const identity of doc.mangaIdentities) {
    mappingIdsByManga.set(identity.id, new Set(identity.providerMappings.map((m) => m.id)));
  }
  const mappingBelongsToManga = (mangaId: string, mappingId: string): boolean =>
    mappingIdsByManga.get(mangaId)?.has(mappingId) ?? false;

  const localCategoryIds = new Set(
    db
      .select({ id: categories.id })
      .from(categories)
      .all()
      .map((row) => row.id),
  );
  const carriedCategoryIds = new Set<string>();
  for (const category of doc.categories ?? []) {
    if (carriedCategoryIds.has(category.id)) {
      add(previewIssues, {
        code: 'restore.duplicate_category',
        message: 'Backup contains the same category id more than once.',
        severity: 'error',
        details: { categoryId: category.id },
      });
    }
    carriedCategoryIds.add(category.id);
  }

  const carriedChapterIds = new Set<string>();
  const carriedChapterReleases = new Set<string>();
  const carriedChapterMangaIds = new Map<string, string>();
  for (const chapter of doc.chapters ?? []) {
    if (carriedChapterIds.has(chapter.id)) {
      add(previewIssues, {
        code: 'restore.duplicate_chapter',
        message: 'Backup contains the same chapter id more than once.',
        severity: 'error',
        details: { chapterId: chapter.id },
      });
    }
    carriedChapterIds.add(chapter.id);
    carriedChapterMangaIds.set(chapter.id, chapter.mangaId);
    // S8 identity is the stable release within a mapping, not the display
    // number: equal numbers with distinct releases/languages are valid rows.
    if (chapter.releaseId !== null) {
      const release = `${chapter.providerMappingId}::${chapter.releaseId}`;
      if (carriedChapterReleases.has(release)) {
        add(previewIssues, {
          code: 'restore.duplicate_chapter_release',
          message: 'Backup contains two chapters for the same provider mapping and release id.',
          severity: 'error',
          details: {
            providerMappingId: chapter.providerMappingId,
            releaseId: chapter.releaseId,
          },
        });
      }
      carriedChapterReleases.add(release);
    }
    if (!identityIds.has(chapter.mangaId)) {
      add(previewIssues, {
        code: 'restore.chapter_missing_identity',
        message: 'Chapter references a manga identity missing from the backup document.',
        severity: 'error',
        details: { chapterId: chapter.id, mangaId: chapter.mangaId },
      });
    } else if (!mappingBelongsToManga(chapter.mangaId, chapter.providerMappingId)) {
      add(previewIssues, {
        code: 'restore.chapter_mapping_missing',
        message: 'Chapter references a provider mapping missing from the backup document.',
        severity: 'error',
        details: { chapterId: chapter.id, providerMappingId: chapter.providerMappingId },
      });
    }
  }

  // v4 always carries chapters. A document with progress or history but no
  // chapter section cannot resolve those rows, so importing them unfiltered
  // would leave orphaned progress behind.
  if (doc.chapters === undefined) {
    if (doc.chapterReadStates !== undefined) {
      add(previewIssues, {
        code: 'restore.read_state_requires_chapters',
        message: 'Chapter progress requires the backup chapter section.',
        severity: 'error',
        details: { count: doc.chapterReadStates.length },
      });
    }
    if (doc.readingHistory !== undefined) {
      add(previewIssues, {
        code: 'restore.history_requires_chapters',
        message: 'Reading history requires the backup chapter section.',
        severity: 'error',
        details: { count: doc.readingHistory.length },
      });
    }
  }

  if (
    doc.releaseEvents !== undefined &&
    doc.releaseEvents.length > 0 &&
    doc.chapters === undefined
  ) {
    add(previewIssues, {
      code: 'restore.release_events_require_chapters',
      message: 'Release events require the backup chapter section.',
      severity: 'error',
      details: { count: doc.releaseEvents.length },
    });
  }
  for (const event of doc.releaseEvents ?? []) {
    const chapterMangaId = carriedChapterMangaIds.get(event.chapterId);
    if (doc.chapters !== undefined && chapterMangaId === undefined) {
      add(previewIssues, {
        code: 'restore.release_event_chapter_missing',
        message: 'Release event points at a chapter missing from the backup document.',
        severity: 'error',
        details: { eventId: event.id, chapterId: event.chapterId },
      });
    } else if (chapterMangaId !== undefined && chapterMangaId !== event.mangaId) {
      add(previewIssues, {
        code: 'restore.release_event_chapter_mismatch',
        message: 'Release event belongs to a different manga identity than its chapter.',
        severity: 'error',
        details: { eventId: event.id, mangaId: event.mangaId, chapterMangaId },
      });
    } else if (!identityIds.has(event.mangaId)) {
      add(previewIssues, {
        code: 'restore.release_event_missing_identity',
        message: 'Release event references a manga identity missing from the backup document.',
        severity: 'error',
        details: { eventId: event.id, mangaId: event.mangaId },
      });
    }
  }

  for (const baseline of doc.releaseBaselines ?? []) {
    if (!identityIds.has(baseline.mangaId)) {
      add(previewIssues, {
        code: 'restore.release_baseline_missing_identity',
        message: 'Release baseline references a manga identity missing from the backup document.',
        severity: 'error',
        details: { mangaId: baseline.mangaId, providerMappingId: baseline.providerMappingId },
      });
    } else if (!mappingBelongsToManga(baseline.mangaId, baseline.providerMappingId)) {
      add(previewIssues, {
        code: 'restore.release_baseline_mapping_missing',
        message:
          'Release baseline references a provider mapping missing from its manga identity in the backup document.',
        severity: 'error',
        details: { mangaId: baseline.mangaId, providerMappingId: baseline.providerMappingId },
      });
    }
  }

  // Older documents carry no chapter section: the restore keeps local chapters
  // whose manga and mapping survive, so only those ids can back a resume pointer.
  const keptLegacyChapterIds = new Set(
    doc.chapters === undefined
      ? db
          .select({
            id: chapters.id,
            mangaId: chapters.mangaId,
            providerMappingId: chapters.providerMappingId,
          })
          .from(chapters)
          .all()
          .filter(
            (row) => identityIds.has(row.mangaId) && seenMappingIds.has(row.providerMappingId),
          )
          .map((row) => row.id)
      : [],
  );

  const dedupedLibrary = dedupeBackupLibrary(doc.library);
  for (const merge of dedupedLibrary.merges) {
    add(previewIssues, {
      code: 'restore.library_duplicates_merged',
      message:
        'Backup contains more than one library entry for the same manga; they are merged into one on restore.',
      severity: 'warning',
      details: {
        mangaId: merge.mangaId,
        keptId: merge.keptId,
        droppedCount: merge.removedIds.length,
      },
    });
  }

  const membershipKeys = new Set<string>();
  for (const entry of dedupedLibrary.library) {
    if (!identityIds.has(entry.mangaId)) {
      add(previewIssues, {
        code: 'restore.library_missing_identity',
        message: 'Library entry references a manga identity missing from the backup document.',
        severity: 'error',
        details: { libraryEntryId: entry.id, mangaId: entry.mangaId },
      });
    }
    for (const categoryId of new Set(entry.categoryIds)) {
      membershipKeys.add(`${String(entry.id)}::${String(categoryId)}`);
      if (doc.categories !== undefined) {
        if (!carriedCategoryIds.has(categoryId)) {
          add(previewIssues, {
            code: 'restore.category_missing',
            message: 'Library entry references a category missing from the backup document.',
            severity: 'error',
            details: { libraryEntryId: entry.id, categoryId },
          });
        }
      } else if (!localCategoryIds.has(categoryId)) {
        // v1-v3 backups carry no category definitions: keep the link only when
        // the category still exists locally instead of failing the whole restore.
        add(previewIssues, {
          code: 'restore.category_missing',
          message:
            'Library entry references a category that is neither in this older backup nor in the local database; the link is skipped on restore.',
          severity: 'warning',
          details: { libraryEntryId: entry.id, categoryId },
        });
      }
    }
    if (entry.lastReadChapterId !== undefined) {
      const kept =
        doc.chapters !== undefined
          ? carriedChapterIds.has(entry.lastReadChapterId)
          : keptLegacyChapterIds.has(entry.lastReadChapterId);
      if (!kept) {
        if (doc.chapters !== undefined) {
          add(previewIssues, {
            code: 'restore.library_chapter_missing',
            message: 'Library entry resume chapter is missing from the backup document.',
            severity: 'error',
            details: { libraryEntryId: entry.id, chapterId: entry.lastReadChapterId },
          });
        } else {
          // The resume chapter is local-only metadata this older document does
          // not carry; clear it instead of leaving a pointer the next export
          // cannot resolve.
          add(previewIssues, {
            code: 'restore.library_resume_chapter_dropped',
            message:
              'Library entry resume chapter is not kept by this older backup; the resume pointer is cleared on restore.',
            severity: 'warning',
            details: { libraryEntryId: entry.id, chapterId: entry.lastReadChapterId },
          });
        }
      }
    }
  }

  const seenReadChapterIds = new Set<string>();
  for (const state of doc.chapterReadStates ?? []) {
    if (seenReadChapterIds.has(state.chapterId)) {
      add(previewIssues, {
        code: 'restore.duplicate_chapter_read_state',
        message: 'Backup contains read state for the same chapter more than once.',
        severity: 'error',
        details: { chapterId: state.chapterId },
      });
    }
    seenReadChapterIds.add(state.chapterId);
    const chapterMangaId = carriedChapterMangaIds.get(state.chapterId);
    if (doc.chapters !== undefined && chapterMangaId === undefined) {
      add(previewIssues, {
        code: 'restore.read_state_chapter_missing',
        message: 'Chapter read state points at a chapter missing from the backup document.',
        severity: 'error',
        details: { chapterId: state.chapterId },
      });
    } else if (chapterMangaId !== undefined && chapterMangaId !== state.mangaId) {
      add(previewIssues, {
        code: 'restore.read_state_chapter_mismatch',
        message: 'Chapter read state belongs to a different manga identity than its chapter.',
        severity: 'error',
        details: { chapterId: state.chapterId, mangaId: state.mangaId, chapterMangaId },
      });
    } else if (!identityIds.has(state.mangaId)) {
      add(previewIssues, {
        code: 'restore.read_state_missing_identity',
        message: 'Chapter read state references a manga identity missing from the backup document.',
        severity: 'error',
        details: { chapterId: state.chapterId, mangaId: state.mangaId },
      });
    } else if (
      state.providerMappingId !== undefined &&
      !mappingBelongsToManga(state.mangaId, state.providerMappingId)
    ) {
      add(previewIssues, {
        code: 'restore.read_state_mapping_missing',
        message:
          'Chapter read state references a provider mapping missing from the backup document.',
        severity: 'error',
        details: { chapterId: state.chapterId, providerMappingId: state.providerMappingId },
      });
    }
  }

  const seenHistoryIds = new Set<string>();
  for (const entry of doc.readingHistory ?? []) {
    if (seenHistoryIds.has(entry.id)) {
      add(previewIssues, {
        code: 'restore.duplicate_reading_history',
        message: 'Backup contains the same reading-history id more than once.',
        severity: 'error',
        details: { historyId: entry.id },
      });
    }
    seenHistoryIds.add(entry.id);
    const chapterMangaId = carriedChapterMangaIds.get(entry.chapterId);
    if (doc.chapters !== undefined && chapterMangaId === undefined) {
      add(previewIssues, {
        code: 'restore.history_chapter_missing',
        message: 'Reading history points at a chapter missing from the backup document.',
        severity: 'error',
        details: { historyId: entry.id, chapterId: entry.chapterId },
      });
    } else if (chapterMangaId !== undefined && chapterMangaId !== entry.mangaId) {
      add(previewIssues, {
        code: 'restore.history_chapter_mismatch',
        message: 'Reading history belongs to a different manga identity than its chapter.',
        severity: 'error',
        details: { historyId: entry.id, mangaId: entry.mangaId, chapterMangaId },
      });
    } else if (!identityIds.has(entry.mangaId)) {
      add(previewIssues, {
        code: 'restore.history_missing_identity',
        message: 'Reading history references a manga identity missing from the backup document.',
        severity: 'error',
        details: { historyId: entry.id, mangaId: entry.mangaId },
      });
    } else if (
      entry.providerMappingId !== undefined &&
      !mappingBelongsToManga(entry.mangaId, entry.providerMappingId)
    ) {
      add(previewIssues, {
        code: 'restore.history_mapping_missing',
        message: 'Reading history references a provider mapping missing from the backup document.',
        severity: 'error',
        details: { historyId: entry.id, providerMappingId: entry.providerMappingId },
      });
    }
  }

  const seenMigrationIds = new Set<string>();
  for (const entry of doc.migrationHistory ?? []) {
    if (seenMigrationIds.has(entry.id)) {
      add(previewIssues, {
        code: 'restore.duplicate_migration_history',
        message: 'Backup contains the same migration-history id more than once.',
        severity: 'error',
        details: { migrationId: entry.id },
      });
    }
    seenMigrationIds.add(entry.id);
    if (!identityIds.has(entry.mangaId)) {
      add(previewIssues, {
        code: 'restore.migration_missing_identity',
        message: 'Migration history references a manga identity missing from the backup document.',
        severity: 'error',
        details: { migrationId: entry.id, mangaId: entry.mangaId },
      });
      continue;
    }
    for (const [field, mappingId] of [
      ['previousDefaultMappingId', entry.previousDefaultMappingId],
      ['previousActiveMappingId', entry.previousActiveMappingId],
    ] as const) {
      if (mappingId !== undefined && !mappingBelongsToManga(entry.mangaId, mappingId)) {
        add(previewIssues, {
          code: 'restore.migration_mapping_missing',
          message: `Migration history ${field} points at a mapping missing from the backup document.`,
          severity: 'error',
          details: { migrationId: entry.id, providerMappingId: mappingId },
        });
      }
    }
  }

  const referencedProviderIds = new Set(
    doc.sourceReferences.map((reference) => reference.providerId),
  );
  for (const identity of doc.mangaIdentities) {
    for (const mapping of identity.providerMappings) {
      if (!referencedProviderIds.has(mapping.providerId)) {
        add(previewIssues, {
          code: 'restore.missing_installed_provider',
          message: 'Backup references a provider mapping without a matching source reference.',
          severity: 'warning',
          details: { providerId: mapping.providerId, mangaId: identity.id },
        });
      }
    }
  }

  const currentIdentityRows = db
    .select({ id: mangaIdentities.id, canonicalTitle: mangaIdentities.canonicalTitle })
    .from(mangaIdentities)
    .all();
  const currentById = new Map(currentIdentityRows.map((r) => [r.id, r.canonicalTitle]));

  for (const identity of doc.mangaIdentities) {
    const currentTitle = currentById.get(identity.id);
    if (currentTitle !== undefined && currentTitle !== identity.canonicalTitle) {
      add(previewIssues, {
        code: 'restore.identity_title_conflict',
        message: 'An identity with the same id already exists with a different canonical title.',
        severity: 'warning',
        details: { mangaId: identity.id },
      });
    }
  }

  const currentLibraryMangaIds = new Set(
    db
      .select({ mangaId: libraryEntries.mangaId })
      .from(libraryEntries)
      .all()
      .map((r) => r.mangaId),
  );
  const backupLibraryMangaIds = new Set(dedupedLibrary.library.map((e) => String(e.mangaId)));
  for (const mangaId of currentLibraryMangaIds) {
    if (!backupLibraryMangaIds.has(mangaId)) {
      add(previewIssues, {
        code: 'restore.destructive.library_removed',
        message:
          'A manga currently in the local library is not present in the backup library list.',
        severity: 'info',
        details: { mangaId },
      });
    }
  }

  // Restore replaces the whole themes table, so a backup without custom themes
  // (v1, or v2 exported with none) deletes every local custom theme.
  const localThemeCount = db.select({ id: themes.id }).from(themes).all().length;
  if (doc.themes.length === 0 && localThemeCount > 0) {
    add(previewIssues, {
      code: 'restore.destructive.themes_removed',
      message: 'Restoring this backup would remove every local custom theme.',
      severity: 'info',
      details: { count: localThemeCount },
    });
  }

  const currentInstalled = await listInstalledExtensions(db);
  const currentProviderIds = new Set(currentInstalled.map((e) => String(e.manifest.id)));
  for (const reference of doc.sourceReferences) {
    // S15 cutover: an unsigned recipe reference (pre-S13 or manual) is listed
    // distinctly. It is display-only: restore never installs, trusts or holds it,
    // and a claimed publisher in a crafted file grants nothing either.
    if (reference.hasRecipe === true && reference.publisher === undefined) {
      add(previewIssues, {
        code: 'restore.legacy_unverified_reference',
        message:
          'This source was an unverified (unsigned) recipe on the exporting device. Restore keeps it as a reference only and never installs or trusts it; reinstall it from a signed source to verify it.',
        severity: 'info',
        details: { providerId: reference.providerId },
      });
    }
    if (reference.hasRecipe === true) {
      add(previewIssues, {
        code: 'restore.recipe_not_restored',
        message:
          'A recipe-backed extension in this backup is not restored or executed; install it again through the recipe review flow to run it.',
        severity: 'info',
        details: { providerId: reference.providerId },
      });
    }
    if (!currentProviderIds.has(String(reference.providerId))) {
      add(previewIssues, {
        code: 'restore.provider_not_installed',
        message:
          'Backup references a provider that is not installed on this device; reinstall it manually to use it.',
        severity: 'info',
        details: { providerId: reference.providerId },
      });
    }
  }

  await Promise.all(
    doc.mangaIdentities.map(async (identity) => {
      const live = await getMangaIdentity(db, toMangaId(identity.id));
      if (
        live !== undefined &&
        live.defaultProviderMappingId !== identity.defaultProviderMappingId
      ) {
        add(previewIssues, {
          code: 'restore.default_mapping_change',
          message: 'Default provider mapping differs between backup and local database.',
          severity: 'info',
          details: { mangaId: identity.id },
        });
      }
    }),
  );

  const localReadStateCount = db
    .select({ chapterId: chapterReadState.chapterId })
    .from(chapterReadState)
    .all().length;
  const localHistoryCount = db.select({ id: readingHistory.id }).from(readingHistory).all().length;
  const localMigrationCount = db
    .select({ id: migrationHistory.id })
    .from(migrationHistory)
    .all().length;
  const localLibraryViewCount = db.select({ id: libraryViews.id }).from(libraryViews).all().length;
  const localReleaseEventCount = db
    .select({ id: releaseEvents.id })
    .from(releaseEvents)
    .all().length;
  const localReleaseBaselineCount = db
    .select({ providerMappingId: releaseBaselines.providerMappingId })
    .from(releaseBaselines)
    .all().length;

  const localChapterCount = db.select({ id: chapters.id }).from(chapters).all().length;
  const counts: RestorePreviewCounts = {
    libraryEntries: dedupedLibrary.library.length,
    categories: doc.categories?.length ?? 0,
    categoryMemberships: membershipKeys.size,
    chapters: doc.chapters?.length ?? 0,
    chapterReadStates: doc.chapterReadStates?.length ?? 0,
    readingHistory: doc.readingHistory?.length ?? 0,
    migrationHistory: doc.migrationHistory?.length ?? 0,
    libraryViews: doc.savedViews?.length ?? 0,
    releaseEvents: doc.releaseEvents?.length ?? 0,
    releaseBaselines: doc.releaseBaselines?.length ?? 0,
  };

  if (doc.categories !== undefined) {
    const removed = [...localCategoryIds].filter((id) => !carriedCategoryIds.has(id)).length;
    if (removed > 0) {
      add(previewIssues, {
        code: 'restore.destructive.categories_removed',
        message: 'Restoring this backup would remove local categories the backup does not contain.',
        severity: 'info',
        details: { count: removed },
      });
    }
  }
  if (doc.chapterReadStates !== undefined && localReadStateCount > counts.chapterReadStates) {
    add(previewIssues, {
      code: 'restore.destructive.read_state_replaced',
      message: 'Restoring this backup would replace local chapter progress with the backup copy.',
      severity: 'info',
      details: { localCount: localReadStateCount, backupCount: counts.chapterReadStates },
    });
  }
  if (doc.readingHistory !== undefined && localHistoryCount > counts.readingHistory) {
    add(previewIssues, {
      code: 'restore.destructive.reading_history_replaced',
      message: 'Restoring this backup would replace local reading history with the backup copy.',
      severity: 'info',
      details: { localCount: localHistoryCount, backupCount: counts.readingHistory },
    });
  }
  if (doc.migrationHistory !== undefined && localMigrationCount > counts.migrationHistory) {
    add(previewIssues, {
      code: 'restore.destructive.migration_history_replaced',
      message: 'Restoring this backup would replace local migration history with the backup copy.',
      severity: 'info',
      details: { localCount: localMigrationCount, backupCount: counts.migrationHistory },
    });
  }
  if (doc.savedViews !== undefined && localLibraryViewCount > counts.libraryViews) {
    add(previewIssues, {
      code: 'restore.destructive.library_views_replaced',
      message: 'Restoring this backup would replace local saved views with the backup copy.',
      severity: 'info',
      details: { localCount: localLibraryViewCount, backupCount: counts.libraryViews },
    });
  }
  if (doc.releaseEvents !== undefined && localReleaseEventCount > counts.releaseEvents) {
    add(previewIssues, {
      code: 'restore.destructive.release_events_replaced',
      message: 'Restoring this backup would replace local release events with the backup copy.',
      severity: 'info',
      details: { localCount: localReleaseEventCount, backupCount: counts.releaseEvents },
    });
  }
  if (doc.releaseBaselines !== undefined && localReleaseBaselineCount > counts.releaseBaselines) {
    add(previewIssues, {
      code: 'restore.destructive.release_baselines_replaced',
      message: 'Restoring this backup would replace local release baselines with the backup copy.',
      severity: 'info',
      details: { localCount: localReleaseBaselineCount, backupCount: counts.releaseBaselines },
    });
  }
  if (doc.chapters !== undefined && localChapterCount > counts.chapters) {
    add(previewIssues, {
      code: 'restore.destructive.chapters_replaced',
      message: 'Restoring this backup would replace local chapter metadata with the backup copy.',
      severity: 'info',
      details: { localCount: localChapterCount, backupCount: counts.chapters },
    });
  }
  if (schemaVersion < 4) {
    add(previewIssues, {
      code: 'restore.legacy_sections_preserved',
      message:
        'This backup predates categories, chapter metadata, chapter progress, reading history and migration history. Local records for those sections are kept.',
      severity: 'info',
      details: { schemaVersion },
    });
  }

  return {
    backupOk: true,
    backupIssues: [],
    previewIssues,
    schemaVersion,
    counts,
    refusedSettings: validation.refusedSettings,
  };
}
