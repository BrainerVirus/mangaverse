import { and, asc, eq, isNull } from 'drizzle-orm';
import type { AppResult } from '@app/shared';
import {
  createAppError,
  err,
  ok,
  toLibraryEntryId,
  toMangaId,
  toProviderMappingId,
  type LibraryEntryId,
  type MangaId,
  type ProviderMappingId,
} from '@app/shared';
import type { AppDrizzleDb } from '../adapter.js';
import {
  chapterReadState,
  chapters,
  downloads,
  libraryEntries,
  mangaIdentities,
  mangaProviderMappings,
} from '../schema.js';
import {
  addProviderMapping,
  getMangaIdentity,
  setDefaultProviderMapping,
} from '../repositories/identities.js';
import {
  getLibraryEntryForManga,
  setLibraryEntryActiveProviderMapping,
} from '../repositories/library.js';
import {
  recordMigrationHistory,
  listMigrationHistoryByBatch,
} from '../repositories/migration-history.js';
import type { MigrationHistoryEntry } from '../repositories/migration-history.js';
import { clearReleaseBaselinesForManga } from '../repositories/release-events.js';

export type MigrationPreviewSeverity = 'info' | 'warning' | 'error';

export interface MigrationPreviewIssue {
  readonly code: string;
  readonly message: string;
  readonly severity: MigrationPreviewSeverity;
}

export interface MigratableLibraryEntry {
  readonly libraryEntryId: LibraryEntryId;
  readonly mangaId: MangaId;
  readonly canonicalTitle: string;
  readonly sourceProviderId: string;
  readonly sourceProviderMangaId: string;
  readonly sourceMappingId: ProviderMappingId;
  readonly isDefaultProvider: boolean;
  readonly isActiveProvider: boolean;
}

export interface MigrationTargetSelection {
  readonly mangaId: MangaId;
  readonly targetProviderMangaId: string;
  readonly targetProviderTitle?: string;
}

/**
 * Offline downloads, chapters and read state are keyed to the source mapping's
 * chapter rows. Migration adds a target mapping and moves provider pointers; it
 * never deletes source mappings, chapters, read state or downloaded files.
 */
export const MIGRATION_DOWNLOAD_POLICY = 'keep_on_source' as const;
export type MigrationDownloadPolicy = typeof MIGRATION_DOWNLOAD_POLICY;

export interface MigrationDownloadSummary {
  readonly policy: MigrationDownloadPolicy;
  readonly totalCount: number;
  /** Downloads that are complete or partial and readable offline. */
  readonly offlineCount: number;
  readonly pendingCount: number;
  readonly failedCount: number;
  /** Source chapter ids that carry a download row, kept on the old source. */
  readonly chapterIds: readonly string[];
}

export type MigrationLastReadStatus =
  | 'no_source_progress'
  | 'target_no_chapters'
  | 'target_missing_chapter'
  | 'comparable';

export interface MigrationLastReadChapter {
  readonly chapterId: string;
  readonly index: number;
  readonly title: string;
  /** `null` when the chapter exists but has no read-state row. */
  readonly readPercent: number | null;
  readonly completed: boolean;
}

export interface MigrationLastReadComparison {
  readonly status: MigrationLastReadStatus;
  readonly source: MigrationLastReadChapter | null;
  readonly target: MigrationLastReadChapter | null;
  readonly sourceChapterCount: number;
  readonly targetChapterCount: number;
  readonly sourceReadStateCount: number;
  /** Read state is keyed by chapter row; migration never copies it to the target. */
  readonly transfersReadState: false;
}

export interface MigrationPreviewItem {
  readonly mangaId: MangaId;
  readonly canonicalTitle: string;
  readonly sourceProviderId: string;
  readonly sourceProviderMangaId: string;
  readonly targetProviderId: string;
  readonly targetProviderMangaId: string;
  /** Target title picked in search, when one was known; manual ids have none. */
  readonly targetProviderTitle?: string;
  readonly willAddMapping: boolean;
  readonly willUpdateDefault: boolean;
  readonly willUpdateActive: boolean;
  readonly libraryEntryPresent: boolean;
  readonly libraryLastReadChapterId?: string;
  readonly sourceChapterCount: number;
  readonly targetChapterCount: number;
  readonly downloads: MigrationDownloadSummary;
  readonly lastRead: MigrationLastReadComparison;
  readonly blocked: boolean;
  readonly issues: readonly MigrationPreviewIssue[];
}

export interface MigrationPreviewReport {
  readonly sourceProviderId: string;
  readonly targetProviderId: string;
  readonly downloadPolicy: MigrationDownloadPolicy;
  readonly items: readonly MigrationPreviewItem[];
  readonly canApply: boolean;
}

export interface MigrationApplyItemResult {
  readonly mangaId: MangaId;
  readonly ok: boolean;
  readonly mappingId?: ProviderMappingId;
  readonly error?: string;
}

export interface MigrationApplyReport {
  /** Groups every row written by one apply call; undo uses it. */
  readonly batchId: string;
  readonly applied: readonly MigrationApplyItemResult[];
  readonly skipped: readonly MigrationApplyItemResult[];
}

export interface MigrationRollbackItemResult {
  readonly mangaId: MangaId;
  readonly ok: boolean;
  readonly error?: string;
}

export interface MigrationRollbackReport {
  readonly restored: readonly MigrationRollbackItemResult[];
  /** Titles whose pointers already matched the pre-migration state. */
  readonly alreadyRestored: readonly MigrationRollbackItemResult[];
  readonly skipped: readonly MigrationRollbackItemResult[];
}

export async function listMigratableLibraryEntries(
  db: AppDrizzleDb,
  sourceProviderId: string,
): Promise<MigratableLibraryEntry[]> {
  const rows = db.select().from(libraryEntries).all();
  const out: MigratableLibraryEntry[] = [];

  for (const row of rows) {
    const mangaId = toMangaId(row.mangaId);
    const identity = await getMangaIdentity(db, mangaId);
    if (identity === undefined) continue;

    const sourceMapping = identity.providerMappings.find((m) => m.providerId === sourceProviderId);
    if (sourceMapping === undefined) continue;

    out.push({
      libraryEntryId: toLibraryEntryId(row.id),
      mangaId,
      canonicalTitle: identity.canonicalTitle,
      sourceProviderId,
      sourceProviderMangaId: sourceMapping.providerMangaId,
      sourceMappingId: sourceMapping.id,
      isDefaultProvider: identity.defaultProviderMappingId === sourceMapping.id,
      isActiveProvider: row.activeProviderMappingId === sourceMapping.id,
    });
  }

  return [...out].sort((a, b) => a.canonicalTitle.localeCompare(b.canonicalTitle));
}

interface MappingChapterSnapshot {
  readonly chapterId: string;
  readonly index: number;
  readonly title: string;
  readonly readPercent: number | null;
  readonly completed: boolean;
  readonly readUpdatedAt: string | null;
  readonly downloadStatus: string | null;
}

function loadMappingChapterSnapshot(
  db: AppDrizzleDb,
  providerMappingId: string,
): MappingChapterSnapshot[] {
  return db
    .select({
      chapterId: chapters.id,
      index: chapters.chapterIndex,
      title: chapters.title,
      readPercent: chapterReadState.readPercent,
      completed: chapterReadState.completed,
      readUpdatedAt: chapterReadState.updatedAt,
      downloadStatus: downloads.status,
    })
    .from(chapters)
    .leftJoin(chapterReadState, eq(chapterReadState.chapterId, chapters.id))
    .leftJoin(downloads, eq(downloads.chapterId, chapters.id))
    .where(eq(chapters.providerMappingId, providerMappingId))
    .orderBy(asc(chapters.chapterIndex), asc(chapters.id))
    .all()
    .map((row) => ({
      chapterId: row.chapterId,
      index: row.index,
      title: row.title,
      readPercent: row.readPercent ?? null,
      completed: row.completed === true,
      readUpdatedAt: row.readUpdatedAt ?? null,
      downloadStatus: row.downloadStatus ?? null,
    }));
}

function emptyDownloadSummary(): MigrationDownloadSummary {
  return {
    policy: MIGRATION_DOWNLOAD_POLICY,
    totalCount: 0,
    offlineCount: 0,
    pendingCount: 0,
    failedCount: 0,
    chapterIds: [],
  };
}

function summarizeDownloads(rows: readonly MappingChapterSnapshot[]): MigrationDownloadSummary {
  const downloaded = rows.filter((row) => row.downloadStatus !== null);
  if (downloaded.length === 0) return emptyDownloadSummary();
  const offline = downloaded.filter(
    (row) => row.downloadStatus === 'complete' || row.downloadStatus === 'partial',
  );
  const pending = downloaded.filter(
    (row) => row.downloadStatus === 'queued' || row.downloadStatus === 'downloading',
  );
  const failed = downloaded.filter((row) => row.downloadStatus === 'failed');
  return {
    policy: MIGRATION_DOWNLOAD_POLICY,
    totalCount: downloaded.length,
    offlineCount: offline.length,
    pendingCount: pending.length,
    failedCount: failed.length,
    chapterIds: downloaded.map((row) => row.chapterId),
  };
}

function toLastReadChapter(row: MappingChapterSnapshot): MigrationLastReadChapter {
  return {
    chapterId: row.chapterId,
    index: row.index,
    title: row.title,
    readPercent: row.readPercent,
    completed: row.completed,
  };
}

function emptyLastReadComparison(
  sourceChapterCount: number,
  targetChapterCount: number,
): MigrationLastReadComparison {
  return {
    status: 'no_source_progress',
    source: null,
    target: null,
    sourceChapterCount,
    targetChapterCount,
    sourceReadStateCount: 0,
    transfersReadState: false,
  };
}

function buildLastReadComparison(
  sourceRows: readonly MappingChapterSnapshot[],
  targetRows: readonly MappingChapterSnapshot[],
  lastReadChapterId: string | undefined,
): MigrationLastReadComparison {
  const sourceReadStateCount = sourceRows.filter((row) => row.readPercent !== null).length;
  const byLibraryPointer =
    lastReadChapterId === undefined || lastReadChapterId === ''
      ? undefined
      : sourceRows.find((row) => row.chapterId === lastReadChapterId);
  const newestRead = sourceRows
    .filter((row) => row.readPercent !== null)
    .sort((a, b) => (b.readUpdatedAt ?? '').localeCompare(a.readUpdatedAt ?? ''))[0];
  const sourceRow = byLibraryPointer ?? newestRead;

  if (sourceRow === undefined) {
    return emptyLastReadComparison(sourceRows.length, targetRows.length);
  }

  const source = toLastReadChapter(sourceRow);
  if (targetRows.length === 0) {
    return {
      status: 'target_no_chapters',
      source,
      target: null,
      sourceChapterCount: sourceRows.length,
      targetChapterCount: 0,
      sourceReadStateCount,
      transfersReadState: false,
    };
  }

  const equivalent = targetRows.find((row) => row.index === sourceRow.index);
  if (equivalent === undefined) {
    return {
      status: 'target_missing_chapter',
      source,
      target: null,
      sourceChapterCount: sourceRows.length,
      targetChapterCount: targetRows.length,
      sourceReadStateCount,
      transfersReadState: false,
    };
  }

  return {
    status: 'comparable',
    source,
    target: toLastReadChapter(equivalent),
    sourceChapterCount: sourceRows.length,
    targetChapterCount: targetRows.length,
    sourceReadStateCount,
    transfersReadState: false,
  };
}

async function buildPreviewItem(
  db: AppDrizzleDb,
  input: {
    readonly sourceProviderId: string;
    readonly targetProviderId: string;
    readonly selection: MigrationTargetSelection;
  },
): Promise<MigrationPreviewItem> {
  const { sourceProviderId, targetProviderId, selection } = input;
  const issues: MigrationPreviewIssue[] = [];

  if (sourceProviderId === targetProviderId) {
    issues.push({
      code: 'migration.same_provider',
      message: 'Source and target providers must be different.',
      severity: 'error',
    });
  }

  const identity = await getMangaIdentity(db, selection.mangaId);
  if (identity === undefined) {
    issues.push({
      code: 'migration.manga_missing',
      message: 'Manga identity was not found.',
      severity: 'error',
    });
    return {
      mangaId: selection.mangaId,
      canonicalTitle: selection.targetProviderTitle ?? selection.targetProviderMangaId,
      sourceProviderId,
      sourceProviderMangaId: '',
      targetProviderId,
      targetProviderMangaId: selection.targetProviderMangaId,
      ...(selection.targetProviderTitle !== undefined
        ? { targetProviderTitle: selection.targetProviderTitle }
        : {}),
      willAddMapping: false,
      willUpdateDefault: false,
      willUpdateActive: false,
      libraryEntryPresent: false,
      sourceChapterCount: 0,
      targetChapterCount: 0,
      downloads: emptyDownloadSummary(),
      lastRead: emptyLastReadComparison(0, 0),
      blocked: true,
      issues,
    };
  }

  const sourceMapping = identity.providerMappings.find((m) => m.providerId === sourceProviderId);
  if (sourceMapping === undefined) {
    issues.push({
      code: 'migration.source_mapping_missing',
      message: 'This title is not linked to the selected source provider.',
      severity: 'error',
    });
  }

  const existingTarget = db
    .select()
    .from(mangaProviderMappings)
    .where(
      and(
        eq(mangaProviderMappings.providerId, targetProviderId),
        eq(mangaProviderMappings.providerMangaId, selection.targetProviderMangaId),
      ),
    )
    .get();

  let willAddMapping = true;
  if (existingTarget !== undefined) {
    if (existingTarget.mangaId !== selection.mangaId) {
      issues.push({
        code: 'migration.target_collision',
        message: 'Target provider manga id is already linked to a different title.',
        severity: 'error',
      });
      willAddMapping = false;
    } else {
      willAddMapping = false;
      issues.push({
        code: 'migration.target_exists',
        message: 'Target provider mapping already exists for this title.',
        severity: 'info',
      });
    }
  }

  const sourceRows =
    sourceMapping === undefined ? [] : loadMappingChapterSnapshot(db, sourceMapping.id);
  const targetMapping =
    existingTarget !== undefined && existingTarget.mangaId === selection.mangaId
      ? existingTarget
      : undefined;
  const targetRows =
    targetMapping === undefined ? [] : loadMappingChapterSnapshot(db, targetMapping.id);
  const downloadsSummary = summarizeDownloads(sourceRows);

  if (sourceRows.length > 0) {
    issues.push({
      code: 'migration.source_chapters',
      message:
        'Downloaded or cached chapters from the source provider may not transfer automatically.',
      severity: 'warning',
    });
  }

  const libraryEntry = await getLibraryEntryForManga(db, selection.mangaId);
  const willUpdateDefault =
    sourceMapping !== undefined && identity.defaultProviderMappingId === sourceMapping.id;
  const willUpdateActive =
    sourceMapping !== undefined &&
    libraryEntry !== undefined &&
    libraryEntry.activeProviderMappingId === sourceMapping.id;
  const lastRead = buildLastReadComparison(sourceRows, targetRows, libraryEntry?.lastReadChapterId);

  const blocked = issues.some((issue) => issue.severity === 'error');

  return {
    mangaId: selection.mangaId,
    canonicalTitle: identity.canonicalTitle,
    sourceProviderId,
    sourceProviderMangaId: sourceMapping?.providerMangaId ?? '',
    targetProviderId,
    targetProviderMangaId: selection.targetProviderMangaId,
    ...(selection.targetProviderTitle !== undefined
      ? { targetProviderTitle: selection.targetProviderTitle }
      : {}),
    willAddMapping: willAddMapping && !blocked,
    willUpdateDefault: willUpdateDefault && !blocked,
    willUpdateActive: willUpdateActive && !blocked,
    libraryEntryPresent: libraryEntry !== undefined,
    ...(libraryEntry?.lastReadChapterId !== null && libraryEntry?.lastReadChapterId !== undefined
      ? { libraryLastReadChapterId: libraryEntry.lastReadChapterId }
      : {}),
    sourceChapterCount: sourceRows.length,
    targetChapterCount: targetRows.length,
    downloads: downloadsSummary,
    lastRead,
    blocked,
    issues,
  };
}

export async function previewProviderMigration(
  db: AppDrizzleDb,
  input: {
    readonly sourceProviderId: string;
    readonly targetProviderId: string;
    readonly selections: readonly MigrationTargetSelection[];
  },
): Promise<MigrationPreviewReport> {
  const items = await Promise.all(
    input.selections.map((selection) =>
      buildPreviewItem(db, {
        sourceProviderId: input.sourceProviderId,
        targetProviderId: input.targetProviderId,
        selection,
      }),
    ),
  );

  const canApply = items.some((item) => !item.blocked);

  return {
    sourceProviderId: input.sourceProviderId,
    targetProviderId: input.targetProviderId,
    downloadPolicy: MIGRATION_DOWNLOAD_POLICY,
    items,
    canApply,
  };
}

async function applySingleMigration(
  db: AppDrizzleDb,
  input: {
    readonly batchId: string;
    readonly sourceProviderId: string;
    readonly targetProviderId: string;
    readonly selection: MigrationTargetSelection;
  },
): Promise<AppResult<ProviderMappingId>> {
  const preview = await buildPreviewItem(db, input);
  if (preview.blocked) {
    const message =
      preview.issues.find((issue) => issue.severity === 'error')?.message ?? 'Migration blocked.';
    return err(createAppError({ code: 'migration.blocked', message }));
  }

  const identity = await getMangaIdentity(db, input.selection.mangaId);
  if (identity === undefined) {
    return err(
      createAppError({ code: 'migration.manga_missing', message: 'Manga identity was not found.' }),
    );
  }

  const sourceMapping = identity.providerMappings.find(
    (m) => m.providerId === input.sourceProviderId,
  );
  if (sourceMapping === undefined) {
    return err(
      createAppError({
        code: 'migration.source_mapping_missing',
        message: 'Source provider mapping was not found.',
      }),
    );
  }

  const previousDefaultMappingId = identity.defaultProviderMappingId;
  const libraryEntry = await getLibraryEntryForManga(db, input.selection.mangaId);
  const previousActiveMappingId = libraryEntry?.activeProviderMappingId;

  let targetMappingId: ProviderMappingId;
  const existingTarget = db
    .select()
    .from(mangaProviderMappings)
    .where(
      and(
        eq(mangaProviderMappings.providerId, input.targetProviderId),
        eq(mangaProviderMappings.providerMangaId, input.selection.targetProviderMangaId),
      ),
    )
    .get();

  if (existingTarget !== undefined) {
    targetMappingId = toProviderMappingId(existingTarget.id);
  } else {
    const added = await addProviderMapping(db, {
      mangaId: input.selection.mangaId,
      providerId: input.targetProviderId,
      providerMangaId: input.selection.targetProviderMangaId,
      ...(input.selection.targetProviderTitle !== undefined
        ? { providerTitle: input.selection.targetProviderTitle }
        : {}),
    });
    if (!added.ok) return added;
    targetMappingId = added.value;
  }

  if (identity.defaultProviderMappingId === sourceMapping.id) {
    const updated = await setDefaultProviderMapping(db, input.selection.mangaId, targetMappingId);
    if (!updated.ok) return updated;
  }

  if (libraryEntry !== undefined && libraryEntry.activeProviderMappingId === sourceMapping.id) {
    const updated = await setLibraryEntryActiveProviderMapping(
      db,
      libraryEntry.id,
      targetMappingId,
    );
    if (!updated.ok) return updated;
  }

  await recordMigrationHistory(db, {
    mangaId: input.selection.mangaId,
    sourceProviderId: input.sourceProviderId,
    sourceProviderMangaId: sourceMapping.providerMangaId,
    targetProviderId: input.targetProviderId,
    targetProviderMangaId: input.selection.targetProviderMangaId,
    batchId: input.batchId,
    previousDefaultMappingId,
    ...(previousActiveMappingId !== undefined ? { previousActiveMappingId } : {}),
  });

  await db
    .update(mangaIdentities)
    .set({ updatedAt: new Date().toISOString() })
    .where(eq(mangaIdentities.id, input.selection.mangaId));

  // A provider migration starts a new checking context: invalidate the title's
  // release baselines so the first check on the target re-seeds with zero events
  // (and a later migration back cannot flood with recreated chapters).
  await clearReleaseBaselinesForManga(db, input.selection.mangaId);

  return ok(targetMappingId);
}

export async function applyProviderMigration(
  db: AppDrizzleDb,
  input: {
    readonly sourceProviderId: string;
    readonly targetProviderId: string;
    readonly selections: readonly MigrationTargetSelection[];
  },
): Promise<AppResult<MigrationApplyReport>> {
  if (input.sourceProviderId === input.targetProviderId) {
    return err(
      createAppError({
        code: 'migration.same_provider',
        message: 'Source and target providers must be different.',
      }),
    );
  }

  const preview = await previewProviderMigration(db, input);
  if (!preview.canApply) {
    return err(
      createAppError({
        code: 'migration.nothing_to_apply',
        message: 'No valid migration selections to apply.',
      }),
    );
  }

  const applied: MigrationApplyItemResult[] = [];
  const skipped: MigrationApplyItemResult[] = [];
  const batchId = crypto.randomUUID();

  for (const selection of input.selections) {
    const itemPreview = preview.items.find((item) => item.mangaId === selection.mangaId);
    if (itemPreview === undefined || itemPreview.blocked) {
      skipped.push({
        mangaId: selection.mangaId,
        ok: false,
        error:
          itemPreview?.issues.find((issue) => issue.severity === 'error')?.message ?? 'Skipped.',
      });
      continue;
    }

    const result = await applySingleMigration(db, {
      batchId,
      sourceProviderId: input.sourceProviderId,
      targetProviderId: input.targetProviderId,
      selection,
    });

    if (!result.ok) {
      skipped.push({ mangaId: selection.mangaId, ok: false, error: result.error.message });
      continue;
    }

    applied.push({ mangaId: selection.mangaId, ok: true, mappingId: result.value });
  }

  if (applied.length === 0) {
    return err(
      createAppError({
        code: 'migration.apply_failed',
        message: 'Migration did not apply any titles.',
      }),
    );
  }

  return ok({ batchId, applied, skipped });
}

async function rollbackSingleMigration(
  db: AppDrizzleDb,
  input: {
    readonly history: MigrationHistoryEntry;
  },
): Promise<AppResult<'restored' | 'already_restored'>> {
  const { history } = input;
  const mangaId = toMangaId(history.mangaId);

  const identity = await getMangaIdentity(db, mangaId);
  if (identity === undefined) {
    return err(
      createAppError({ code: 'migration.manga_missing', message: 'Manga identity was not found.' }),
    );
  }

  const targetMapping = identity.providerMappings.find(
    (mapping) =>
      mapping.providerId === history.targetProviderId &&
      mapping.providerMangaId === history.targetProviderMangaId,
  );
  if (targetMapping === undefined) {
    return err(
      createAppError({
        code: 'migration.rollback_mapping_missing',
        message: 'The target mapping no longer exists.',
      }),
    );
  }

  const sourceMapping = identity.providerMappings.find(
    (mapping) =>
      mapping.providerId === history.sourceProviderId &&
      mapping.providerMangaId === history.sourceProviderMangaId,
  );
  // Older rows have no recorded pointers; the source mapping is the only
  // pre-migration state they can describe.
  const previousDefaultMappingId =
    history.previousDefaultMappingId === undefined
      ? sourceMapping?.id
      : toProviderMappingId(history.previousDefaultMappingId);
  if (previousDefaultMappingId === undefined) {
    return err(
      createAppError({
        code: 'migration.rollback_history_missing',
        message: 'The migration history does not record the previous default provider.',
      }),
    );
  }

  const currentDefault = identity.defaultProviderMappingId;
  const defaultAlreadyRestored = currentDefault === previousDefaultMappingId;
  const defaultNeedsRestore = !defaultAlreadyRestored && currentDefault === targetMapping.id;
  if (!defaultAlreadyRestored && !defaultNeedsRestore) {
    return err(
      createAppError({
        code: 'migration.rollback_not_feasible',
        message: 'The default provider changed after this migration.',
      }),
    );
  }

  const libraryEntry = await getLibraryEntryForManga(db, mangaId);
  const currentActive = libraryEntry?.activeProviderMappingId;
  const previousActiveMappingId = history.previousActiveMappingId;
  const activeAlreadyRestored = currentActive === previousActiveMappingId;
  const activeNeedsRestore = !activeAlreadyRestored && currentActive === targetMapping.id;
  // No active mapping is a valid pre-migration state; only a mapping the user
  // pointed elsewhere makes the undo unsafe.
  if (libraryEntry !== undefined && !activeAlreadyRestored && !activeNeedsRestore) {
    return err(
      createAppError({
        code: 'migration.rollback_not_feasible',
        message: 'The active provider changed after this migration.',
      }),
    );
  }

  if (!defaultNeedsRestore && !activeNeedsRestore) {
    return ok('already_restored');
  }

  if (defaultNeedsRestore) {
    const restored = await setDefaultProviderMapping(db, mangaId, previousDefaultMappingId);
    if (!restored.ok) return restored;
  }

  if (activeNeedsRestore && libraryEntry !== undefined) {
    const restored = await setLibraryEntryActiveProviderMapping(
      db,
      libraryEntry.id,
      previousActiveMappingId === undefined
        ? undefined
        : toProviderMappingId(previousActiveMappingId),
    );
    if (!restored.ok) return restored;
  }

  await db
    .update(mangaIdentities)
    .set({ updatedAt: new Date().toISOString() })
    .where(eq(mangaIdentities.id, mangaId));

  // Rolling back is another context switch; re-seed on the restored mapping.
  await clearReleaseBaselinesForManga(db, mangaId);

  return ok('restored');
}

/**
 * Undo the mapping pointers one applied batch changed.
 * Added target mappings stay: deleting them would discard library state the
 * user may already be reading from.
 */
export async function rollbackProviderMigration(
  db: AppDrizzleDb,
  input: {
    readonly batchId: string;
  },
): Promise<AppResult<MigrationRollbackReport>> {
  const history = await listMigrationHistoryByBatch(db, input.batchId);
  if (history.length === 0) {
    return err(
      createAppError({
        code: 'migration.rollback_history_missing',
        message: 'No migration history exists for this batch.',
      }),
    );
  }

  const restored: MigrationRollbackItemResult[] = [];
  const alreadyRestored: MigrationRollbackItemResult[] = [];
  const skipped: MigrationRollbackItemResult[] = [];

  for (const entry of history) {
    const result = await rollbackSingleMigration(db, { history: entry });

    if (!result.ok) {
      skipped.push({ mangaId: toMangaId(entry.mangaId), ok: false, error: result.error.message });
      continue;
    }

    if (result.value === 'already_restored') {
      alreadyRestored.push({ mangaId: toMangaId(entry.mangaId), ok: true });
      continue;
    }

    restored.push({ mangaId: toMangaId(entry.mangaId), ok: true });
  }

  if (restored.length === 0 && alreadyRestored.length === 0) {
    return err(
      createAppError({
        code: 'migration.rollback_unavailable',
        message: skipped[0]?.error ?? 'Rollback is not available for these titles.',
      }),
    );
  }

  return ok({ restored, alreadyRestored, skipped });
}

export type MigrationVerifyMode = 'applied' | 'rolled_back';
export type MigrationVerifyStatus = 'passed' | 'warning' | 'failed';

/** Preflight baseline captured for one title, so verification checks real losses. */
export interface MigrationVerificationExpectation {
  readonly mangaId: MangaId;
  readonly libraryEntryExpected?: boolean;
  readonly sourceChapterCount?: number;
  readonly targetChapterCount?: number;
  readonly downloadCount?: number;
  readonly offlineDownloadCount?: number;
  readonly downloadChapterIds?: readonly string[];
  readonly sourceReadStateCount?: number;
  readonly lastReadStatus?: MigrationLastReadStatus;
  readonly lastReadChapterId?: string | null;
  readonly lastReadSourceChapterId?: string;
  readonly lastReadSourceReadPercent?: number | null;
  readonly lastReadSourceCompleted?: boolean;
  readonly lastReadTargetChapterId?: string;
  readonly lastReadTargetReadPercent?: number | null;
  readonly lastReadTargetCompleted?: boolean;
}

export interface MigrationVerificationItem {
  readonly mangaId: MangaId;
  readonly canonicalTitle: string;
  readonly sourceProviderId: string;
  readonly sourceProviderMangaId: string;
  readonly targetProviderId: string;
  readonly targetProviderMangaId: string;
  readonly historyId: string;
  readonly sourceMappingId?: ProviderMappingId;
  readonly targetMappingId?: ProviderMappingId;
  readonly status: MigrationVerifyStatus;
  readonly sourceMappingPresent: boolean;
  readonly targetMappingPresent: boolean;
  readonly expectedDefaultMappingId: string;
  readonly actualDefaultMappingId: string;
  readonly defaultPointerOk: boolean;
  readonly expectedActiveMappingId: string | null;
  readonly actualActiveMappingId: string | null;
  readonly activePointerOk: boolean;
  readonly libraryEntryExpected: boolean;
  readonly libraryEntryPresent: boolean;
  readonly lastReadChapterId: string | null;
  readonly lastReadChapterIndex?: number;
  readonly lastReadPercent?: number | null;
  readonly lastReadCompleted?: boolean;
  readonly continueChapterId?: string;
  readonly continueResolves: boolean;
  readonly lastReadResolves: boolean | null;
  readonly expectedSourceChapterCount: number | null;
  readonly expectedTargetChapterCount: number | null;
  readonly sourceChapterCount: number;
  readonly targetChapterCount: number;
  readonly chaptersPreserved: boolean;
  readonly expectedSourceReadStateCount: number | null;
  readonly sourceReadStateCount: number;
  readonly readStateStatus: 'preserved' | 'changed' | 'lost' | 'none';
  readonly lastReadChanged: boolean;
  readonly targetReadStateUnchanged: boolean | null;
  readonly expectedDownloadCount: number | null;
  readonly expectedOfflineDownloadCount: number | null;
  readonly downloadCount: number;
  readonly offlineDownloadCount: number;
  readonly orphanDownloadCount: number;
  readonly downloadsStatus: 'retained' | 'changed' | 'lost' | 'none';
}

export interface MigrationVerifyReport {
  readonly batchId: string;
  readonly mode: MigrationVerifyMode;
  readonly status: MigrationVerifyStatus;
  readonly items: readonly MigrationVerificationItem[];
  readonly passedCount: number;
  readonly warningCount: number;
  readonly failedCount: number;
}

interface ChapterLookup {
  readonly chapterId: string;
  readonly index: number;
  readonly title: string;
  readonly readPercent: number | null;
  readonly completed: boolean;
}

function loadChapterLookup(db: AppDrizzleDb, chapterId: string): ChapterLookup | undefined {
  const row = db
    .select({
      chapterId: chapters.id,
      index: chapters.chapterIndex,
      title: chapters.title,
      readPercent: chapterReadState.readPercent,
      completed: chapterReadState.completed,
    })
    .from(chapters)
    .leftJoin(chapterReadState, eq(chapterReadState.chapterId, chapters.id))
    .where(eq(chapters.id, chapterId))
    .get();
  if (row === undefined) return undefined;
  return {
    chapterId: row.chapterId,
    index: row.index,
    title: row.title,
    readPercent: row.readPercent ?? null,
    completed: row.completed === true,
  };
}

function countOrphanDownloads(db: AppDrizzleDb, mangaId: string): number {
  return db
    .select({ chapterId: downloads.chapterId })
    .from(downloads)
    .leftJoin(chapters, eq(chapters.id, downloads.chapterId))
    .where(and(eq(downloads.mangaId, mangaId), isNull(chapters.id)))
    .all().length;
}

function sameReadState(
  actual: { readonly readPercent: number | null; readonly completed: boolean },
  expectedPercent: number | null,
  expectedCompleted: boolean,
): boolean {
  if (expectedPercent === null) return actual.readPercent === null;
  return (
    actual.readPercent !== null &&
    Math.abs(actual.readPercent - expectedPercent) <= 1e-6 &&
    actual.completed === expectedCompleted
  );
}

function normalizeOptionalId(value: string | null | undefined): string | undefined {
  return value === null || value === undefined || value === '' ? undefined : value;
}

function verifySingleMigration(input: {
  readonly db: AppDrizzleDb;
  readonly history: MigrationHistoryEntry;
  readonly identity: NonNullable<Awaited<ReturnType<typeof getMangaIdentity>>>;
  readonly libraryEntry: Awaited<ReturnType<typeof getLibraryEntryForManga>>;
  readonly mode: MigrationVerifyMode;
  readonly expectation: MigrationVerificationExpectation | undefined;
}): MigrationVerificationItem {
  const { db, history, identity, libraryEntry, mode, expectation } = input;
  const mangaId = toMangaId(history.mangaId);
  const sourceMapping = identity.providerMappings.find(
    (mapping) =>
      mapping.providerId === history.sourceProviderId &&
      mapping.providerMangaId === history.sourceProviderMangaId,
  );
  const targetMapping = identity.providerMappings.find(
    (mapping) =>
      mapping.providerId === history.targetProviderId &&
      mapping.providerMangaId === history.targetProviderMangaId,
  );
  const sourceMappingPresent = sourceMapping !== undefined;
  const targetMappingPresent = targetMapping !== undefined;
  const sourceRows =
    sourceMapping === undefined ? [] : loadMappingChapterSnapshot(db, sourceMapping.id);
  const targetRows =
    targetMapping === undefined ? [] : loadMappingChapterSnapshot(db, targetMapping.id);
  const downloadsSummary = summarizeDownloads(sourceRows);
  const orphanDownloadCount = countOrphanDownloads(db, history.mangaId);

  const previousDefault = history.previousDefaultMappingId ?? sourceMapping?.id ?? '';
  const previousActive = normalizeOptionalId(history.previousActiveMappingId) ?? null;
  const actualDefaultMappingId = identity.defaultProviderMappingId;
  const actualActiveMappingId = normalizeOptionalId(libraryEntry?.activeProviderMappingId) ?? null;

  let expectedDefaultMappingId: string;
  let expectedActiveMappingId: string | null;
  if (mode === 'applied') {
    expectedDefaultMappingId =
      targetMapping !== undefined && previousDefault === sourceMapping?.id
        ? targetMapping.id
        : previousDefault;
    expectedActiveMappingId =
      targetMapping !== undefined && previousActive === sourceMapping?.id
        ? targetMapping.id
        : previousActive;
  } else {
    expectedDefaultMappingId = previousDefault;
    expectedActiveMappingId = previousActive;
  }
  const defaultPointerOk =
    actualDefaultMappingId === expectedDefaultMappingId &&
    !(mode === 'applied' && previousDefault === sourceMapping?.id && targetMapping === undefined);
  const activePointerOk =
    actualActiveMappingId === expectedActiveMappingId &&
    !(mode === 'applied' && previousActive === sourceMapping?.id && targetMapping === undefined);

  const libraryEntryExpected = expectation?.libraryEntryExpected ?? false;
  const libraryEntryPresent = libraryEntry !== undefined;
  const libraryEntryOk = !libraryEntryExpected || libraryEntryPresent;

  const expectedSourceChapterCount = expectation?.sourceChapterCount ?? null;
  const expectedTargetChapterCount = expectation?.targetChapterCount ?? null;
  const chaptersPreserved =
    sourceMappingPresent &&
    (expectedSourceChapterCount === null || sourceRows.length >= expectedSourceChapterCount) &&
    (expectedTargetChapterCount === null || targetRows.length >= expectedTargetChapterCount);

  const lastReadChapterId = normalizeOptionalId(libraryEntry?.lastReadChapterId) ?? null;
  const lastReadLookup =
    lastReadChapterId === null ? undefined : loadChapterLookup(db, lastReadChapterId);
  const lastReadResolves = lastReadChapterId === null ? null : lastReadLookup !== undefined;
  const fallbackChapter =
    lastReadChapterId !== null
      ? undefined
      : db
          .select({ id: chapters.id })
          .from(chapters)
          .where(eq(chapters.mangaId, history.mangaId))
          .orderBy(asc(chapters.chapterIndex), asc(chapters.id))
          .limit(1)
          .get();
  const continueChapterId = lastReadChapterId !== null ? lastReadChapterId : fallbackChapter?.id;
  const continueResolves =
    lastReadChapterId !== null ? lastReadResolves === true : fallbackChapter !== undefined;

  const sourceReadStateCount = sourceRows.filter((row) => row.readPercent !== null).length;
  const expectedSourceReadStateCount = expectation?.sourceReadStateCount ?? null;
  const expectedLastRead = expectation?.lastReadChapterId;
  const lastReadChanged =
    expectedLastRead !== undefined &&
    (normalizeOptionalId(expectedLastRead) ?? null) !== lastReadChapterId;

  let readStateStatus: 'preserved' | 'changed' | 'lost' | 'none' = 'none';
  if (expectation !== undefined) {
    if (
      expectedSourceReadStateCount !== null &&
      sourceReadStateCount < expectedSourceReadStateCount
    ) {
      readStateStatus = 'lost';
    }
    if (readStateStatus !== 'lost' && expectation.lastReadSourceChapterId !== undefined) {
      const sourceRow = sourceRows.find(
        (row) => row.chapterId === expectation.lastReadSourceChapterId,
      );
      if (sourceRow === undefined || sourceRow.readPercent === null) {
        readStateStatus = 'lost';
      } else if (
        !sameReadState(
          sourceRow,
          expectation.lastReadSourceReadPercent ?? null,
          expectation.lastReadSourceCompleted ?? false,
        )
      ) {
        readStateStatus = 'changed';
      } else {
        readStateStatus = 'preserved';
      }
    }
    if (lastReadChanged && readStateStatus !== 'lost') readStateStatus = 'changed';
  }

  let targetReadStateUnchanged: boolean | null = null;
  if (expectation?.lastReadTargetChapterId !== undefined) {
    const targetLookup = loadChapterLookup(db, expectation.lastReadTargetChapterId);
    targetReadStateUnchanged =
      targetLookup !== undefined &&
      sameReadState(
        targetLookup,
        expectation.lastReadTargetReadPercent ?? null,
        expectation.lastReadTargetCompleted ?? false,
      );
  }

  const expectedDownloadCount = expectation?.downloadCount ?? null;
  const expectedOfflineDownloadCount = expectation?.offlineDownloadCount ?? null;
  const expectedDownloadIds = expectation?.downloadChapterIds;
  const actualDownloadIds = new Set(downloadsSummary.chapterIds);
  const missingExpectedDownload =
    expectedDownloadIds !== undefined &&
    expectedDownloadIds.some((chapterId) => !actualDownloadIds.has(chapterId));
  const hasDownloadBaseline =
    expectedDownloadIds !== undefined ||
    expectedDownloadCount !== null ||
    expectedOfflineDownloadCount !== null;
  let downloadsStatus: 'retained' | 'changed' | 'lost' | 'none';
  if (hasDownloadBaseline) {
    const totalExpected = expectedDownloadCount ?? expectedDownloadIds?.length ?? 0;
    const offlineExpected = expectedOfflineDownloadCount ?? 0;
    if (
      orphanDownloadCount > 0 ||
      missingExpectedDownload ||
      downloadsSummary.totalCount < totalExpected ||
      downloadsSummary.offlineCount < offlineExpected
    ) {
      downloadsStatus = 'lost';
    } else if (totalExpected === 0 && downloadsSummary.totalCount === 0) {
      downloadsStatus = 'none';
    } else if (
      downloadsSummary.totalCount === totalExpected &&
      downloadsSummary.offlineCount === offlineExpected
    ) {
      downloadsStatus = 'retained';
    } else {
      downloadsStatus = 'changed';
    }
  } else if (orphanDownloadCount > 0) {
    downloadsStatus = 'lost';
  } else {
    downloadsStatus = downloadsSummary.totalCount > 0 ? 'retained' : 'none';
  }

  const failed =
    !sourceMappingPresent ||
    !defaultPointerOk ||
    !activePointerOk ||
    !chaptersPreserved ||
    !libraryEntryOk ||
    lastReadResolves === false ||
    (mode === 'applied' && !targetMappingPresent) ||
    readStateStatus === 'lost' ||
    downloadsStatus === 'lost';
  const warned =
    (mode === 'rolled_back' && !targetMappingPresent) ||
    lastReadChanged ||
    readStateStatus === 'changed' ||
    targetReadStateUnchanged === false ||
    downloadsStatus === 'changed' ||
    (libraryEntryPresent && !continueResolves);
  const status: MigrationVerifyStatus = failed ? 'failed' : warned ? 'warning' : 'passed';

  return {
    mangaId,
    canonicalTitle: identity.canonicalTitle,
    sourceProviderId: history.sourceProviderId,
    sourceProviderMangaId: history.sourceProviderMangaId,
    targetProviderId: history.targetProviderId,
    targetProviderMangaId: history.targetProviderMangaId,
    historyId: history.id,
    ...(sourceMapping !== undefined ? { sourceMappingId: sourceMapping.id } : {}),
    ...(targetMapping !== undefined ? { targetMappingId: targetMapping.id } : {}),
    status,
    sourceMappingPresent,
    targetMappingPresent,
    expectedDefaultMappingId,
    actualDefaultMappingId,
    defaultPointerOk,
    expectedActiveMappingId,
    actualActiveMappingId,
    activePointerOk,
    libraryEntryExpected,
    libraryEntryPresent,
    lastReadChapterId,
    ...(lastReadLookup !== undefined
      ? {
          lastReadChapterIndex: lastReadLookup.index,
          lastReadPercent: lastReadLookup.readPercent,
          lastReadCompleted: lastReadLookup.completed,
        }
      : {}),
    ...(continueChapterId !== undefined ? { continueChapterId } : {}),
    continueResolves,
    lastReadResolves,
    expectedSourceChapterCount,
    expectedTargetChapterCount,
    sourceChapterCount: sourceRows.length,
    targetChapterCount: targetRows.length,
    chaptersPreserved,
    expectedSourceReadStateCount,
    sourceReadStateCount,
    readStateStatus,
    lastReadChanged,
    targetReadStateUnchanged,
    expectedDownloadCount,
    expectedOfflineDownloadCount,
    downloadCount: downloadsSummary.totalCount,
    offlineDownloadCount: downloadsSummary.offlineCount,
    orphanDownloadCount,
    downloadsStatus,
  };
}

/**
 * Reads the local database after apply (or rollback) and checks every recorded
 * title in the batch against the migration history and the preflight baseline.
 * It never trusts the apply return value alone: mappings, pointers, chapters,
 * library entry/continue, read state and retained downloads are all re-read.
 */
export async function verifyProviderMigration(
  db: AppDrizzleDb,
  input: {
    readonly batchId: string;
    readonly mode?: MigrationVerifyMode;
    readonly expectations?: readonly MigrationVerificationExpectation[];
  },
): Promise<AppResult<MigrationVerifyReport>> {
  const mode = input.mode ?? 'applied';
  const history = await listMigrationHistoryByBatch(db, input.batchId);
  if (history.length === 0) {
    return err(
      createAppError({
        code: 'migration.verify_history_missing',
        message: 'No migration history exists for this batch.',
      }),
    );
  }

  const expectationsByManga = new Map<string, MigrationVerificationExpectation>();
  for (const expectation of input.expectations ?? []) {
    expectationsByManga.set(expectation.mangaId, expectation);
  }

  const items: MigrationVerificationItem[] = [];
  for (const entry of history) {
    const identity = await getMangaIdentity(db, toMangaId(entry.mangaId));
    if (identity === undefined) {
      items.push({
        mangaId: toMangaId(entry.mangaId),
        canonicalTitle: entry.canonicalTitle ?? entry.mangaId,
        sourceProviderId: entry.sourceProviderId,
        sourceProviderMangaId: entry.sourceProviderMangaId,
        targetProviderId: entry.targetProviderId,
        targetProviderMangaId: entry.targetProviderMangaId,
        historyId: entry.id,
        status: 'failed',
        sourceMappingPresent: false,
        targetMappingPresent: false,
        expectedDefaultMappingId: entry.previousDefaultMappingId ?? '',
        actualDefaultMappingId: '',
        defaultPointerOk: false,
        expectedActiveMappingId: normalizeOptionalId(entry.previousActiveMappingId) ?? null,
        actualActiveMappingId: null,
        activePointerOk: false,
        libraryEntryExpected: true,
        libraryEntryPresent: false,
        lastReadChapterId: null,
        continueResolves: false,
        lastReadResolves: null,
        expectedSourceChapterCount: null,
        expectedTargetChapterCount: null,
        sourceChapterCount: 0,
        targetChapterCount: 0,
        chaptersPreserved: false,
        expectedSourceReadStateCount: null,
        sourceReadStateCount: 0,
        readStateStatus: 'none',
        lastReadChanged: false,
        targetReadStateUnchanged: null,
        expectedDownloadCount: null,
        expectedOfflineDownloadCount: null,
        downloadCount: 0,
        offlineDownloadCount: 0,
        orphanDownloadCount: 0,
        downloadsStatus: 'none',
      });
      continue;
    }
    const libraryEntry = await getLibraryEntryForManga(db, toMangaId(entry.mangaId));
    items.push(
      verifySingleMigration({
        db,
        history: entry,
        identity,
        libraryEntry,
        mode,
        expectation: expectationsByManga.get(entry.mangaId),
      }),
    );
  }

  const failedCount = items.filter((item) => item.status === 'failed').length;
  const warningCount = items.filter((item) => item.status === 'warning').length;
  const passedCount = items.length - failedCount - warningCount;
  return ok({
    batchId: input.batchId,
    mode,
    status: failedCount > 0 ? 'failed' : warningCount > 0 ? 'warning' : 'passed',
    items,
    passedCount,
    warningCount,
    failedCount,
  });
}
