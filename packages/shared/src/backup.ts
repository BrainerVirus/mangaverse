import type { BackupAppSettings } from './app-settings.js';
import {
  adaptLegacyBackupDocument,
  legacyBackupDocumentSchema,
  parseV5BackupDocument,
  toBackupValidationIssues,
  type BackupParseOutcome,
} from './backup-schema.js';
import type { ChapterId, ChapterReadState } from './chapter.js';
import type { ProviderContentSelection } from './content-selection.js';
import type { ExtensionSourceReference } from './extension-install.js';
import type { CategoryId, LibraryCategory, LibraryEntry, LibraryEntryId } from './library.js';
import type { LibrarySavedView } from './library-views.js';
import type { MangaId, MangaIdentity, ProviderId, ProviderMappingId } from './manga.js';
import { isPlainObject } from './object.js';
import type { ReaderSettings } from './reader-settings.js';
import type { ReleaseBaselineRecord, ReleaseEventRecord } from './release-events.js';
import { createAppError, type AppError } from './result.js';
import type { ThemeDefinition } from './theme-definition.js';
import type { StatusAnimation, StatusStyle } from './status-style.js';
import type { ThemeAppearancePreference, ThemePetPreference } from './theme-pet.js';

export const BACKUP_SCHEMA_VERSION = 5 as const;
/**
 * v1 predates custom themes, v2 predates app settings, v3 predates categories,
 * chapter metadata, chapter read state, reading history and migration history,
 * v4 predates typed chapter languages/release identity, content selections,
 * provider overrides and source references; all are readable through the
 * canonical v5 adapter, and new exports write v5. Saved library views (W4.3)
 * add an optional `savedViews` section inside v5: older v5 files omit it and
 * restore cleanly, and older readers drop the unknown optional key, so no
 * schema bump is needed. `savedViews` is set on every new export; since W4.4/B3 each
 * carries the canonical version 2 smart-shelf `predicate` (older files with a legacy
 * `filter` normalize on read). Release radar
 * events (W4.4/B1) add the same kind of optional `releaseEvents` section,
 * and their optional `releaseBaselines` section carries the per-mapping first-check
 * baselines so a restore keeps recording only genuinely new chapters.
 */
export const SUPPORTED_BACKUP_SCHEMA_VERSIONS: readonly number[] = [1, 2, 3, 4, 5];

export { BACKUP_LIMITS } from './backup-schema.js';

export interface BackupMetadata {
  readonly createdAt: string;
  readonly appVersion: string;
  readonly deviceName?: string;
}

/**
 * A provider's language override: one typed `contentSelection` from the shared
 * model (`inherit`, `all`, or ordered `only`). Provider enablement, health,
 * credentials, rate limits and arbitrary settings are not part of a backup.
 */
export interface BackupProviderSnapshot {
  readonly providerId: ProviderId;
  readonly contentSelection: ProviderContentSelection;
}

export interface BackupSettingsSnapshot {
  readonly providerSnapshots: readonly BackupProviderSnapshot[];
}

export interface ThemeSettings {
  /** A built-in preset id or a custom theme id stored in the `themes` table. */
  readonly themeId: string;
  readonly dark: boolean;
  /** Optional appearance override; `system` follows the device preference. Old backups omit it. */
  readonly appearance?: ThemeAppearancePreference;
  /** Optional theme pet override; `auto` (the default) follows the active theme. */
  readonly pet?: ThemePetPreference;
  /** Optional status-page illustration style (error pages only); omitted means Sumi & the Theme Pets. */
  readonly statusStyle?: StatusStyle;
  /** Optional status animation concept; omitted means Peek & Blink. */
  readonly statusAnimation?: StatusAnimation;
}

export interface BackupReadingHistoryEntry {
  readonly id: string;
  readonly mangaId: MangaId;
  readonly chapterId: ChapterId;
  readonly readAt: string;
  readonly providerMappingId?: ProviderMappingId;
}

/**
 * Chapter metadata only: pages are rehydrated from the provider on open.
 * `providerChapterId` (raw request/locator id) and `releaseId` (stable release
 * identity) are distinct typed fields; `language` is the canonical content
 * language with `und` for unknown. Legacy v4 files without language/releaseId
 * are adapted to `language: 'und'`, `releaseId: null`, `providerChapterId: null`.
 */
export interface BackupChapter {
  readonly id: ChapterId;
  readonly mangaId: MangaId;
  readonly providerMappingId: ProviderMappingId;
  readonly providerId?: ProviderId;
  readonly providerChapterId: string | null;
  readonly releaseId: string | null;
  readonly language: string;
  readonly title: string;
  readonly index: number;
  readonly volume?: string;
  readonly publishedAt?: string;
  readonly createdAt?: string;
  readonly updatedAt?: string;
}

/**
 * Migration history is stored without titles: `mangaId` still resolves the
 * canonical title, and provider titles travel on the identity's mappings.
 */
export interface BackupMigrationHistoryEntry {
  readonly id: string;
  readonly mangaId: MangaId;
  readonly sourceProviderId: ProviderId;
  readonly sourceProviderMangaId: string;
  readonly targetProviderId: ProviderId;
  readonly targetProviderMangaId: string;
  readonly completedAt: string;
  readonly notes?: string;
  readonly batchId?: string;
  readonly previousDefaultMappingId?: ProviderMappingId;
  readonly previousActiveMappingId?: ProviderMappingId;
}

export interface BackupDocumentV5 {
  readonly schemaVersion: typeof BACKUP_SCHEMA_VERSION;
  readonly metadata: BackupMetadata;
  readonly library: readonly LibraryEntry[];
  readonly mangaIdentities: readonly MangaIdentity[];
  /**
   * Safe reviewed export-device annotations shown at preview (never raw install
   * rows, recipes or approvals). Restore neither persists them nor creates
   * installs/bindings, so a re-export after a wipe has `[]`.
   */
  readonly sourceReferences: readonly ExtensionSourceReference[];
  readonly readerSettings: ReaderSettings;
  readonly providerSettings: BackupSettingsSnapshot;
  readonly themeSettings: ThemeSettings;
  /** Custom themes only: built-ins are resolved from code. */
  readonly themes: readonly ThemeDefinition[];
  /** Absent in v1 and v2 backups, which predate app settings. */
  readonly appSettings?: BackupAppSettings;
  /** Absent in v1-v3 backups. Category memberships travel on `library[].categoryIds`. */
  readonly categories?: readonly LibraryCategory[];
  /** Absent in v1-v3 backups: metadata for the chapters read state points at. */
  readonly chapters?: readonly BackupChapter[];
  /** Absent in v1-v3 backups; older restores keep local progress instead of clearing it. */
  readonly chapterReadStates?: readonly ChapterReadState[];
  /** Absent in v1-v3 backups; older restores keep local history instead of clearing it. */
  readonly readingHistory?: readonly BackupReadingHistoryEntry[];
  /** Absent in v1-v3 backups; older restores keep local migration history. */
  readonly migrationHistory?: readonly BackupMigrationHistoryEntry[];
  /**
   * Saved library views (W4.3/Q7, owner decision O8d). Optional for older v4/v5
   * files: when absent the restore keeps local saved views; new exports always
   * set the array (possibly empty) and restore replaces the local views with it.
   */
  readonly savedViews?: readonly LibrarySavedView[];
  /**
   * Release radar events (W4.4/B1). Optional for older v4/v5 files: when absent
   * the restore keeps local events whose chapters survive; new exports always
   * set the array (possibly empty) and restore replaces local events with it.
   */
  readonly releaseEvents?: readonly ReleaseEventRecord[];
  /**
   * Release radar baselines (W4.4/B1). Optional for older v4/v5 files: when
   * absent the restore keeps local baselines whose title and mapping survive;
   * new exports always set the array (possibly empty) and restore replaces the
   * local baselines with it. A baseline whose mapping is missing from the
   * backup is refused rather than silently dropped.
   */
  readonly releaseBaselines?: readonly ReleaseBaselineRecord[];
}

/** Historical name kept for callers; validation always returns the newest canonical model. */
export type BackupDocumentV1 = BackupDocumentV5;
export type BackupDocument = BackupDocumentV5;

export type BackupRefusedSettingReason = 'device_local' | 'not_host_allowlisted';

/** A settings field present in a backup that this build refuses to restore. */
export interface BackupRefusedSetting {
  readonly path: string;
  readonly key: string;
  readonly reason: BackupRefusedSettingReason;
}

export interface BackupValidationIssue {
  readonly path: string;
  readonly code: string;
  readonly message: string;
}

export type BackupValidationResult =
  | {
      readonly ok: true;
      readonly value: BackupDocumentV5;
      readonly issues: readonly BackupValidationIssue[];
      readonly refusedSettings: readonly BackupRefusedSetting[];
    }
  | {
      readonly ok: false;
      readonly error: AppError;
      readonly issues: readonly BackupValidationIssue[];
      readonly refusedSettings: readonly BackupRefusedSetting[];
    };

/**
 * Validates a whole backup document, nested entities included. Legacy v1-v4
 * inputs pass the frozen legacy schema and one canonical adapter into the v5
 * model; v5 inputs validate directly against the newest model. The `{ok,
 * value?, error?, issues, refusedSettings}` shape keeps parse-backup-file,
 * restore-preview and restore-apply on one canonical contract.
 */
export function validateBackupDocument(input: unknown): BackupValidationResult {
  if (!isPlainObject(input)) {
    const message = 'Backup document must be an object.';
    return {
      ok: false,
      error: createAppError({ code: 'backup.invalid', message }),
      issues: [{ path: '', code: 'backup.invalid', message }],
      refusedSettings: [],
    };
  }

  const version = Number(input['schemaVersion']);
  if (!SUPPORTED_BACKUP_SCHEMA_VERSIONS.includes(version)) {
    const message = `Expected schemaVersion ${SUPPORTED_BACKUP_SCHEMA_VERSIONS.join(' or ')}, got ${String(input['schemaVersion'])}`;
    return {
      ok: false,
      error: createAppError({
        code: 'backup.invalid',
        message: 'Unsupported or missing backup schemaVersion.',
        details: { received: String(input['schemaVersion']) },
      }),
      issues: [{ path: 'schemaVersion', code: 'backup.invalid', message }],
      refusedSettings: [],
    };
  }

  let outcome: BackupParseOutcome;
  if (version === 5) {
    outcome = parseV5BackupDocument(input);
  } else {
    const legacy = legacyBackupDocumentSchema.safeParse(input);
    if (!legacy.success) {
      return {
        ok: false,
        error: createAppError({
          code: 'backup.invalid',
          message:
            toBackupValidationIssues(legacy.error)[0]?.message ?? 'Backup validation failed.',
        }),
        issues: toBackupValidationIssues(legacy.error),
        refusedSettings: [],
      };
    }
    outcome = adaptLegacyBackupDocument(legacy.data, input);
  }

  if (!outcome.ok || outcome.value === undefined) {
    const issues = outcome.issues;
    const first = issues[0];
    return {
      ok: false,
      error: createAppError({
        code: first?.path.startsWith('readerSettings')
          ? 'reader.settings.invalid'
          : 'backup.invalid',
        message: first?.message ?? 'Backup validation failed.',
        ...(first !== undefined ? { details: { path: first.path } } : {}),
      }),
      issues,
      refusedSettings: outcome.refusedSettings,
    };
  }

  return {
    ok: true,
    value: outcome.value,
    issues: [],
    refusedSettings: outcome.refusedSettings,
  };
}

export interface BackupLibraryMerge {
  readonly mangaId: MangaId;
  readonly keptId: LibraryEntryId;
  readonly removedIds: readonly LibraryEntryId[];
}

export interface BackupLibraryDedupeResult {
  readonly library: readonly LibraryEntry[];
  readonly removedIds: readonly LibraryEntryId[];
  readonly removedCount: number;
  readonly merges: readonly BackupLibraryMerge[];
}

function nonEmpty(value: string | undefined): string | undefined {
  return value !== undefined && value.trim() !== '' ? value : undefined;
}

/** A present timestamp beats an absent one; otherwise compare codepoints. */
function compareTimestamps(a: string | undefined, b: string | undefined): number {
  const left = nonEmpty(a);
  const right = nonEmpty(b);
  if (left === right) return 0;
  if (left === undefined) return -1;
  if (right === undefined) return 1;
  return left < right ? -1 : 1;
}

function isBetterKeeper(candidate: LibraryEntry, current: LibraryEntry): boolean {
  const byUpdatedAt = compareTimestamps(candidate.updatedAt, current.updatedAt);
  if (byUpdatedAt !== 0) return byUpdatedAt > 0;
  const byAddedAt = compareTimestamps(candidate.addedAt, current.addedAt);
  if (byAddedAt !== 0) return byAddedAt > 0;
  return candidate.id < current.id;
}

function earliest(values: readonly (string | undefined)[]): string | undefined {
  let out: string | undefined;
  for (const value of values) {
    const timestamp = nonEmpty(value);
    if (timestamp === undefined) continue;
    if (out === undefined || timestamp < out) out = timestamp;
  }
  return out;
}

function latest(values: readonly (string | undefined)[]): string | undefined {
  let out: string | undefined;
  for (const value of values) {
    const timestamp = nonEmpty(value);
    if (timestamp === undefined) continue;
    if (out === undefined || timestamp > out) out = timestamp;
  }
  return out;
}

/**
 * Backups exported before migration 0003 can hold two library entries for one
 * manga, which the unique index now rejects. Merge each group deterministically:
 * the entry with the latest non-empty `updatedAt` keeps its identity and status
 * fields, with ties broken by the latest non-empty `addedAt` and then the
 * codepoint-smallest `id`. Categories, favorite, progress and timestamps
 * combine so a restore loses no progress written to a duplicate.
 */
export function dedupeBackupLibrary(library: readonly LibraryEntry[]): BackupLibraryDedupeResult {
  const groups = new Map<string, LibraryEntry[]>();
  for (const entry of library) {
    const group = groups.get(entry.mangaId);
    if (group === undefined) groups.set(entry.mangaId, [entry]);
    else group.push(entry);
  }

  const out: LibraryEntry[] = [];
  const removedIds: LibraryEntryId[] = [];
  const merges: BackupLibraryMerge[] = [];

  for (const group of groups.values()) {
    if (group.length === 1) {
      out.push(group[0]!);
      continue;
    }

    let keeperIndex = 0;
    for (let index = 1; index < group.length; index += 1) {
      if (isBetterKeeper(group[index]!, group[keeperIndex]!)) keeperIndex = index;
    }
    const keeper = group[keeperIndex]!;
    const ordered = [keeper, ...group.filter((_, index) => index !== keeperIndex)];

    const categoryIds: CategoryId[] = [];
    const seenCategories = new Set<string>();
    let progressPercent: number | undefined;
    let furthestEntry: LibraryEntry | undefined;
    for (const entry of ordered) {
      for (const categoryId of entry.categoryIds) {
        if (seenCategories.has(categoryId)) continue;
        seenCategories.add(categoryId);
        categoryIds.push(categoryId);
      }
      if (entry.progressPercent !== undefined) {
        if (progressPercent === undefined || entry.progressPercent > progressPercent) {
          progressPercent = entry.progressPercent;
          furthestEntry = entry;
        } else if (
          entry.progressPercent === progressPercent &&
          furthestEntry?.lastReadChapterId === undefined &&
          entry.lastReadChapterId !== undefined
        ) {
          furthestEntry = entry;
        }
      }
    }

    const notes =
      nonEmpty(keeper.notes) ??
      ordered.map((entry) => nonEmpty(entry.notes)).find((value) => value !== undefined);
    const lastReadChapterId = furthestEntry?.lastReadChapterId ?? keeper.lastReadChapterId;
    const addedAt = earliest(ordered.map((entry) => entry.addedAt));
    const updatedAt = latest(ordered.map((entry) => entry.updatedAt));
    const dropped = ordered.slice(1);

    out.push({
      id: keeper.id,
      mangaId: keeper.mangaId,
      favorite: ordered.some((entry) => entry.favorite),
      categoryIds,
      status: keeper.status,
      unreadCount: keeper.unreadCount,
      ...(lastReadChapterId !== undefined ? { lastReadChapterId } : {}),
      ...(keeper.activeProviderMappingId !== undefined
        ? { activeProviderMappingId: keeper.activeProviderMappingId }
        : {}),
      ...(progressPercent !== undefined ? { progressPercent } : {}),
      ...(notes !== undefined ? { notes } : {}),
      ...(addedAt !== undefined ? { addedAt } : {}),
      ...(updatedAt !== undefined ? { updatedAt } : {}),
    });

    removedIds.push(...dropped.map((entry) => entry.id));
    merges.push({
      mangaId: keeper.mangaId,
      keptId: keeper.id,
      removedIds: dropped.map((entry) => entry.id),
    });
  }

  return { library: out, removedIds, removedCount: removedIds.length, merges };
}
