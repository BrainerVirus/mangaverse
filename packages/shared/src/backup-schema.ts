import { z } from 'zod';

import type { AppSettings, BackupAppSettings } from './app-settings.js';
import {
  refusedBackupAppSettingKeys,
  shareableAppSettings,
  validateAppSettings,
  validateBackupAppSettings,
} from './app-settings.js';
import type { BackupDocumentV5, BackupRefusedSetting, BackupValidationIssue } from './backup.js';
import type { ProviderContentSelection } from './content-selection.js';
import {
  libraryFilterToShelfPredicate,
  validateLibraryFilter,
  validateLibraryShelfPredicate,
} from './library-shelves.js';
import { validateLibraryViewName } from './library-views.js';
import {
  legacyContentSelection,
  parseProviderContentSelection,
  parseStrictContentSelection,
  parseStrictProviderContentSelection,
} from './content-selection.js';
import type { ExtensionInstallMetadata } from './extension-install.js';
import {
  MAX_SOURCE_REFERENCE_LOCATOR_LENGTH,
  MAX_SOURCE_REFERENCE_TEXT_LENGTH,
  MAX_SOURCE_REFERENCE_VERSION_LENGTH,
  toExtensionSourceReference,
} from './extension-install.js';
import {
  MAX_LANGUAGE_TAG_LENGTH,
  normalizeChapterLanguage,
  normalizeLanguageTag,
} from './language-tags.js';
import { MANGA_DEMOGRAPHICS, type ContentRating, type MangaStatus } from './manga.js';
import { isPlainObject } from './object.js';
import type { ProviderManifest } from './provider.js';
import { validateProviderManifest } from './provider.js';
import type { ReaderSettings } from './reader-settings.js';
import { validateReaderSettingsForBackup } from './reader-settings.js';
import { isReleaseEventInstant, normalizeReleaseEventInstant } from './release-events.js';
import { createAppError, ok, type AppError, type AppResult } from './result.js';
import type { ThemeDefinition } from './theme-definition.js';
import { normalizeStatusAnimation, normalizeStatusStyle } from './status-style.js';
import { isThemeAppearancePreference, normalizeThemePetPreference } from './theme-pet.js';
import { normalizeThemeDefinitionShape, validateThemeDefinitionShape } from './theme-definition.js';

/**
 * Backup document validation. v1-v4 inputs are first parsed by the frozen
 * legacy schema and migrated by one canonical adapter into the v5 model; v5
 * inputs are validated directly against the newest typed model. Every restore
 * path therefore receives one canonical `BackupDocumentV5` shape and never a
 * cast-through legacy object.
 *
 * Normal parser on purpose: the renderer CSP has no unsafe-eval, so `z.compile`
 * would silently fall back (same ruling as `@app/theme` and the MangaDex schemas).
 */

const nonEmptyString = z
  .string()
  .refine((value) => value.trim().length > 0, { error: 'Must be a non-empty string.' });
const optionalString = nonEmptyString.exactOptional();
const optionalText = z.string().exactOptional();

/** Per-field bounds for the new v5 identity fields (aligned with recipe limits). */
export const BACKUP_LIMITS = {
  providerIdLength: 256,
  releaseIdLength: 256,
  providerChapterIdLength: 1024,
  sourceReferenceLocatorLength: MAX_SOURCE_REFERENCE_LOCATOR_LENGTH,
  sourceReferenceTextLength: MAX_SOURCE_REFERENCE_TEXT_LENGTH,
  sourceReferenceVersionLength: MAX_SOURCE_REFERENCE_VERSION_LENGTH,
} as const;

const boundedNonEmptyString = (max: number, message: string) =>
  z
    .string({ error: message })
    .max(max, { error: message })
    .refine((value) => value.trim().length > 0, { error: message });

/**
 * A link the UI renders as `href`. The provider install path only ever stores
 * http(s) URLs, so a backup that carries `javascript:` or `data:` is not a
 * value this app produced; refuse it instead of trusting the file.
 */
const webUrl = z.url({ protocol: /^https?$/, error: 'Must be an http(s) URL.' });

/**
 * A public origin-root locator: no credentials, query, fragment or deeper path can
 * travel in a backup. Export omits non-root locators; restore rejects them typed.
 */
const publicWebUrl = webUrl
  .max(MAX_SOURCE_REFERENCE_LOCATOR_LENGTH, {
    error: `Public locator must be at most ${MAX_SOURCE_REFERENCE_LOCATOR_LENGTH} characters.`,
  })
  .refine(
    (value) => {
      const parsed = URL.parse(value);
      return (
        parsed !== null &&
        parsed.username === '' &&
        parsed.password === '' &&
        parsed.search === '' &&
        parsed.hash === '' &&
        parsed.pathname === '/'
      );
    },
    {
      error:
        'Must be a public origin-root http(s) URL without credentials, query, fragment or path.',
    },
  );

const mangaTitleSchema = z.object({
  locale: optionalString,
  value: nonEmptyString,
});

const mangaPersonSchema = z.object({
  name: nonEmptyString,
  role: optionalText,
});

const mangaTagSchema = z.object({
  id: optionalString,
  label: nonEmptyString,
  namespace: optionalText,
});

const providerMappingSchema = z.object({
  id: nonEmptyString,
  providerId: nonEmptyString,
  providerMangaId: nonEmptyString,
  providerTitle: optionalText,
  providerUrl: optionalText,
  lastSyncedAt: optionalText,
});

const userTitleOverrideSchema = z.object({
  title: optionalText,
  coverImageUrl: optionalText,
  rating: z.number().exactOptional(),
  notes: optionalText,
});

const trackingLinkSchema = z.object({
  service: nonEmptyString,
  externalId: nonEmptyString,
  externalUrl: optionalText,
  lastSyncedAt: optionalText,
});

/** A title's own chapter languages; refused, never narrowed, when malformed. */
const chapterSelectionSchema = z.unknown().transform((value, ctx) => {
  const parsed = parseStrictContentSelection(value);
  if (parsed === undefined) {
    ctx.addIssue({
      code: 'custom',
      message:
        'Title chapter languages must be all languages or a non-empty bounded list of language codes.',
    });
    return z.NEVER;
  }
  return parsed;
});

const mangaIdentitySchema = z.object({
  id: nonEmptyString,
  canonicalTitle: nonEmptyString,
  alternativeTitles: z.array(mangaTitleSchema),
  authors: z.array(mangaPersonSchema),
  artists: z.array(mangaPersonSchema),
  tags: z.array(mangaTagSchema),
  status: z.enum([
    'ongoing',
    'completed',
    'hiatus',
    'cancelled',
    'unknown',
  ] satisfies MangaStatus[]),
  contentRating: z.enum([
    'unknown',
    'safe',
    'suggestive',
    'mature',
    'explicit',
  ] satisfies ContentRating[]),
  language: optionalText,
  providerMappings: z.array(providerMappingSchema),
  defaultProviderMappingId: nonEmptyString,
  preferredChapterSourceId: optionalString,
  chapterSelection: chapterSelectionSchema.exactOptional(),
  description: optionalText,
  coverImageUrl: optionalText,
  releaseYear: z.number().int().exactOptional(),
  demographic: z.enum(MANGA_DEMOGRAPHICS).exactOptional(),
  finalChapter: optionalText,
  merged: z.boolean(),
  mergedFromIds: z.array(nonEmptyString).exactOptional(),
  userOverrides: userTitleOverrideSchema.exactOptional(),
  trackingLinks: z.array(trackingLinkSchema).exactOptional(),
  createdAt: optionalText,
  updatedAt: optionalText,
});

const libraryEntrySchema = z.object({
  id: nonEmptyString,
  mangaId: nonEmptyString,
  favorite: z.boolean(),
  categoryIds: z.array(nonEmptyString),
  status: z.enum(['reading', 'completed', 'on_hold', 'dropped', 'planned']),
  unreadCount: z.number().int().nonnegative(),
  lastReadChapterId: optionalString,
  activeProviderMappingId: optionalString,
  progressPercent: z.number().exactOptional(),
  notes: optionalText,
  addedAt: optionalText,
  updatedAt: optionalText,
});

const categorySchema = z.object({
  id: nonEmptyString,
  name: nonEmptyString,
  color: optionalText,
  pinned: z.boolean().exactOptional(),
  sortIndex: z.number().int().exactOptional(),
  createdAt: optionalText,
  updatedAt: optionalText,
});

const readingProgressSchema = z.object({
  readPercent: z.number().min(0).max(100),
  lastPageIndex: z.number().int().nonnegative(),
  completed: z.boolean(),
  startedAt: optionalText,
  updatedAt: optionalText,
});

const chapterReadStateSchema = z.object({
  chapterId: nonEmptyString,
  mangaId: nonEmptyString,
  providerMappingId: optionalString,
  progress: readingProgressSchema,
});

const readingHistorySchema = z.object({
  id: nonEmptyString,
  mangaId: nonEmptyString,
  chapterId: nonEmptyString,
  readAt: nonEmptyString,
  providerMappingId: optionalString,
});

const migrationHistorySchema = z.object({
  id: nonEmptyString,
  mangaId: nonEmptyString,
  sourceProviderId: nonEmptyString,
  sourceProviderMangaId: nonEmptyString,
  targetProviderId: nonEmptyString,
  targetProviderMangaId: nonEmptyString,
  completedAt: nonEmptyString,
  notes: optionalText,
  batchId: optionalString,
  previousDefaultMappingId: optionalString,
  previousActiveMappingId: optionalString,
});

const extensionWarningSchema = z.object({
  code: nonEmptyString,
  message: nonEmptyString,
  severity: z.enum(['info', 'warning', 'error']).exactOptional(),
});

const providerManifestSchema = z.custom<ProviderManifest>(
  // The manifest has a dedicated validator; reusing it keeps one rule set instead
  // of duplicating capability, permission and platform checks here.
  (value) => validateProviderManifest(value).ok,
  { error: 'Extension manifest failed validation.' },
);

const installedExtensionSchema = z.object({
  id: nonEmptyString,
  manifest: providerManifestSchema,
  sourceUrl: webUrl,
  manifestUrl: optionalText,
  registryUrl: optionalText,
  checksum: optionalText,
  installedVersion: nonEmptyString,
  enabled: z.boolean(),
  installedAt: nonEmptyString,
  updatedAt: optionalText,
  state: z.enum(['pending', 'installing', 'installed', 'disabled', 'failed', 'uninstalled']),
  health: z.enum(['ok', 'degraded', 'broken', 'unknown']),
  warnings: z.array(extensionWarningSchema),
});

const providerSnapshotLegacySchema = z.object({
  providerId: nonEmptyString,
  label: optionalText,
  settings: z.record(z.string(), z.unknown()),
});

/**
 * Reader settings and custom themes already have validators the settings UI and
 * the theme repository share; wrapping them keeps their messages, defaulting and
 * duplicate rules identical to the previous backup validator.
 */
function fromValidator<T>(
  validate: (input: unknown) => AppResult<T>,
  issuePath?: (error: AppError) => readonly (string | number)[],
) {
  return z
    .unknown()
    .default(undefined)
    .transform((value, ctx) => {
      const result = validate(value);
      if (!result.ok) {
        ctx.addIssue({
          code: 'custom',
          message: result.error.message,
          ...(issuePath !== undefined ? { path: [...issuePath(result.error)] } : {}),
        });
        return z.NEVER;
      }
      return result.value;
    });
}

const readerSettingsSchema = fromValidator<ReaderSettings>(validateReaderSettingsForBackup);

/** Missing in v1 and v2 backups; when present it must satisfy the settings contract. */
const appSettingsBackupSchema =
  fromValidator<BackupAppSettings>(validateBackupAppSettings).exactOptional();

const themeSettingsSchema = z
  .object({
    themeId: optionalString,
    // Backups written before the themeId migration carry `presetId`; both map to themeId.
    presetId: optionalString,
    dark: z.boolean(),
    // Optional additions (redesign foundation): older backups omit both and still parse.
    appearance: z.unknown().optional(),
    pet: z.unknown().optional(),
    statusStyle: z.unknown().optional(),
    statusAnimation: z.unknown().optional(),
  })
  .transform((value, ctx) => {
    const themeId = value.themeId ?? value.presetId;
    if (themeId === undefined) {
      ctx.addIssue({ code: 'custom', message: 'themeId is required.' });
      return z.NEVER;
    }
    const appearance = isThemeAppearancePreference(value.appearance) ? value.appearance : undefined;
    const pet = normalizeThemePetPreference(value.pet);
    const statusStyle = normalizeStatusStyle(value.statusStyle);
    const statusAnimation = normalizeStatusAnimation(value.statusAnimation);
    return {
      themeId,
      dark: value.dark,
      ...(appearance !== undefined ? { appearance } : {}),
      ...(pet !== undefined ? { pet } : {}),
      ...(statusStyle !== undefined ? { statusStyle } : {}),
      ...(statusAnimation !== undefined ? { statusAnimation } : {}),
    };
  });

function validateThemeDefinitions(input: unknown): AppResult<readonly ThemeDefinition[]> {
  if (input === undefined) {
    return ok([]);
  }
  if (!Array.isArray(input)) {
    return errorResult('Must be an array.');
  }

  const out: ThemeDefinition[] = [];
  const seen = new Set<string>();
  for (const [index, item] of input.entries()) {
    const result = validateThemeDefinitionShape(item);
    if (!result.ok) {
      const path = `themes.${index}.${result.issues[0]?.path ?? ''}`;
      return errorResult(`${path}: ${result.issues[0]?.message ?? 'Invalid theme.'}`, path);
    }
    if (seen.has(result.value.id)) {
      const path = `themes.${index}.id`;
      return errorResult(`${path}: Duplicate theme id "${result.value.id}".`, path);
    }
    seen.add(result.value.id);
    out.push(normalizeThemeDefinitionShape(result.value));
  }
  return ok(out);
}

function errorResult(message: string, path?: string): AppResult<never> {
  return {
    ok: false,
    error: createAppError({
      code: 'backup.invalid',
      message,
      ...(path !== undefined ? { details: { path } } : {}),
    }),
  };
}

const themesSchema = fromValidator<readonly ThemeDefinition[]>(
  validateThemeDefinitions,
  (error) => {
    const path = error.details?.['path'];
    if (path === undefined) return [];
    const segments = String(path).split('.');
    // `ctx.addIssue` prefixes the field path; drop the leading `themes` segment.
    return segments[0] === 'themes' ? segments.slice(1) : segments;
  },
);

// ---------------------------------------------------------------------------
// Legacy (v1-v4) schema: frozen shape for old files before the canonical adapter.
// ---------------------------------------------------------------------------

const legacyBackupChapterSchema = z.object({
  id: nonEmptyString,
  mangaId: nonEmptyString,
  providerMappingId: nonEmptyString,
  providerId: optionalString,
  providerChapterId: optionalString,
  releaseId: optionalString,
  language: optionalText,
  title: nonEmptyString,
  index: z.number().int(),
  volume: optionalText,
  publishedAt: optionalText,
  createdAt: optionalText,
  updatedAt: optionalText,
});

export const legacyBackupDocumentSchema = z.object({
  schemaVersion: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  metadata: z.object({
    createdAt: nonEmptyString,
    appVersion: nonEmptyString,
    deviceName: optionalText,
  }),
  library: z.array(libraryEntrySchema),
  mangaIdentities: z.array(mangaIdentitySchema),
  installedExtensions: z.array(installedExtensionSchema),
  readerSettings: readerSettingsSchema,
  providerSettings: z.object({ providerSnapshots: z.array(providerSnapshotLegacySchema) }),
  themeSettings: themeSettingsSchema,
  themes: themesSchema,
  appSettings: fromValidator<AppSettings>(
    // Live settings validator: adapts pre-S8 preferredLanguages on read.
    validateAppSettings,
  ).exactOptional(),
  categories: z.array(categorySchema).exactOptional(),
  chapters: z.array(legacyBackupChapterSchema).exactOptional(),
  chapterReadStates: z.array(chapterReadStateSchema).exactOptional(),
  readingHistory: z.array(readingHistorySchema).exactOptional(),
  migrationHistory: z.array(migrationHistorySchema).exactOptional(),
});

// ---------------------------------------------------------------------------
// Canonical v5 schema: typed language/release identity, content selections and
// source references.
// ---------------------------------------------------------------------------

const boundedProviderId = boundedNonEmptyString(
  BACKUP_LIMITS.providerIdLength,
  `Provider id must be a non-empty string of at most ${BACKUP_LIMITS.providerIdLength} characters.`,
);

const chapterLanguageSchema = z
  .string({ error: 'Chapter language must be a canonical language tag.' })
  .max(MAX_LANGUAGE_TAG_LENGTH, { error: 'Chapter language is too long.' })
  .transform((value, ctx) => {
    const normalized = normalizeLanguageTag(value);
    if (normalized === undefined) {
      ctx.addIssue({ code: 'custom', message: 'Chapter language must be a valid language tag.' });
      return z.NEVER;
    }
    return normalized;
  });

const nullableReleaseIdSchema = z
  .string({ error: 'releaseId must be a non-empty string or null.' })
  .trim()
  .min(1, { error: 'releaseId must be a non-empty string or null.' })
  .max(BACKUP_LIMITS.releaseIdLength, {
    error: `releaseId must be at most ${BACKUP_LIMITS.releaseIdLength} characters.`,
  })
  .nullable()
  .default(null);

const nullableProviderChapterIdSchema = z
  .string({ error: 'providerChapterId must be a non-empty string or null.' })
  .trim()
  .min(1, { error: 'providerChapterId must be a non-empty string or null.' })
  .max(BACKUP_LIMITS.providerChapterIdLength, {
    error: `providerChapterId must be at most ${BACKUP_LIMITS.providerChapterIdLength} characters.`,
  })
  .nullable()
  .default(null);

const backupChapterSchema = z.object({
  id: nonEmptyString,
  mangaId: nonEmptyString,
  providerMappingId: nonEmptyString,
  providerId: optionalString,
  /** Raw provider request/locator id; distinct from the stable release id. */
  providerChapterId: nullableProviderChapterIdSchema,
  /** Stable provider release identity within the mapping; null for unresolved legacy rows. */
  releaseId: nullableReleaseIdSchema,
  /** Canonical content language, `und` when unknown. */
  language: chapterLanguageSchema,
  title: nonEmptyString,
  index: z.number().int(),
  volume: optionalText,
  publishedAt: optionalText,
  createdAt: optionalText,
  updatedAt: optionalText,
});

const strictProviderContentSelectionSchema = z.unknown().transform((value, ctx) => {
  const parsed = parseStrictProviderContentSelection(value);
  if (parsed === undefined) {
    ctx.addIssue({
      code: 'custom',
      message:
        'Provider content selection must inherit, be all languages, or be a non-empty bounded list of language codes.',
    });
    return z.NEVER;
  }
  return parsed;
});

const providerSnapshotV5Schema = z.object({
  providerId: boundedProviderId,
  contentSelection: strictProviderContentSelectionSchema,
});

const sourceReferenceSchema = z.strictObject({
  providerId: boundedProviderId,
  name: boundedNonEmptyString(
    MAX_SOURCE_REFERENCE_TEXT_LENGTH,
    `Source name must be a non-empty string of at most ${MAX_SOURCE_REFERENCE_TEXT_LENGTH} characters.`,
  ),
  version: boundedNonEmptyString(
    MAX_SOURCE_REFERENCE_VERSION_LENGTH,
    `Source version must be a non-empty string of at most ${MAX_SOURCE_REFERENCE_VERSION_LENGTH} characters.`,
  ),
  publisher: boundedNonEmptyString(
    MAX_SOURCE_REFERENCE_TEXT_LENGTH,
    `Source publisher must be a non-empty string of at most ${MAX_SOURCE_REFERENCE_TEXT_LENGTH} characters.`,
  ).exactOptional(),
  sourceUrl: publicWebUrl.exactOptional(),
  hasRecipe: z.boolean().exactOptional(),
});

const backupLibraryFilterSchema = z.unknown().transform((value, ctx) => {
  const result = validateLibraryFilter(value);
  if (!result.ok) {
    ctx.addIssue({ code: 'custom', message: result.error.message });
    return z.NEVER;
  }
  return result.value;
});

const backupLibraryViewNameSchema = z.unknown().transform((value, ctx) => {
  const result = validateLibraryViewName(value);
  if (!result.ok) {
    ctx.addIssue({ code: 'custom', message: result.error.message });
    return z.NEVER;
  }
  return result.value;
});

const backupLibraryPredicateSchema = z.unknown().transform((value, ctx) => {
  const result = validateLibraryShelfPredicate(value);
  if (!result.ok) {
    ctx.addIssue({ code: 'custom', message: result.error.message });
    return z.NEVER;
  }
  return result.value;
});

const backupLibraryViewSchema = z
  .object({
    id: nonEmptyString,
    name: backupLibraryViewNameSchema,
    filter: backupLibraryFilterSchema.exactOptional(),
    predicate: backupLibraryPredicateSchema.exactOptional(),
    position: z.number().int().nonnegative(),
    createdAt: optionalText,
    updatedAt: optionalText,
  })
  .transform((value, ctx) => {
    const hasFilter = value.filter !== undefined;
    const hasPredicate = value.predicate !== undefined;
    if (hasFilter === hasPredicate) {
      ctx.addIssue({
        code: 'custom',
        path: ['filter'],
        message: hasFilter
          ? 'Saved view carries both filter and predicate.'
          : 'Saved view filter or predicate is required.',
      });
      return z.NEVER;
    }
    const predicate = hasPredicate
      ? value.predicate
      : value.filter === undefined
        ? undefined
        : libraryFilterToShelfPredicate(value.filter);
    if (predicate === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['filter'],
        message: 'Saved view filter or predicate is required.',
      });
      return z.NEVER;
    }
    return {
      id: value.id,
      name: value.name,
      predicate,
      position: value.position,
      ...(value.createdAt !== undefined ? { createdAt: value.createdAt } : {}),
      ...(value.updatedAt !== undefined ? { updatedAt: value.updatedAt } : {}),
    };
  });

const backupLibraryViewsSchema = z.array(backupLibraryViewSchema).superRefine((views, ctx) => {
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  for (const [index, view] of views.entries()) {
    if (seenIds.has(view.id)) {
      ctx.addIssue({
        code: 'custom',
        path: [index, 'id'],
        message: `Duplicate saved view id "${view.id}".`,
      });
    }
    seenIds.add(view.id);
    const name = view.name.toLowerCase();
    if (seenNames.has(name)) {
      ctx.addIssue({
        code: 'custom',
        path: [index, 'name'],
        message: `Duplicate saved view name "${view.name}".`,
      });
    }
    seenNames.add(name);
  }
});

const releaseEventInstantSchema = z
  .string({ error: 'Release event timestamp must be an ISO-8601 instant.' })
  .refine(isReleaseEventInstant, {
    error: 'Release event timestamp must be an ISO-8601 instant.',
  })
  .transform((value) => normalizeReleaseEventInstant(value) ?? value);

const releaseBaselineInstantSchema = z
  .string({ error: 'Release baseline timestamp must be an ISO-8601 instant.' })
  .refine(isReleaseEventInstant, {
    error: 'Release baseline timestamp must be an ISO-8601 instant.',
  })
  .transform((value) => normalizeReleaseEventInstant(value) ?? value);

const backupReleaseEventSchema = z.object({
  id: nonEmptyString,
  mangaId: nonEmptyString,
  chapterId: nonEmptyString,
  providerId: boundedProviderId.exactOptional(),
  detectedAt: releaseEventInstantSchema,
  seenAt: releaseEventInstantSchema.exactOptional(),
  dismissedAt: releaseEventInstantSchema.exactOptional(),
});

const backupReleaseEventsSchema = z.array(backupReleaseEventSchema).superRefine((events, ctx) => {
  const seenIds = new Set<string>();
  const seenChapters = new Set<string>();
  for (const [index, event] of events.entries()) {
    if (seenIds.has(event.id)) {
      ctx.addIssue({
        code: 'custom',
        path: [index, 'id'],
        message: `Duplicate release event id "${event.id}".`,
      });
    }
    seenIds.add(event.id);
    if (seenChapters.has(event.chapterId)) {
      ctx.addIssue({
        code: 'custom',
        path: [index, 'chapterId'],
        message: `Duplicate release event chapter id "${event.chapterId}".`,
      });
    }
    seenChapters.add(event.chapterId);
  }
});

const backupReleaseBaselineSchema = z.object({
  mangaId: nonEmptyString,
  providerMappingId: nonEmptyString,
  baselinedAt: releaseBaselineInstantSchema,
});

const backupReleaseBaselinesSchema = z
  .array(backupReleaseBaselineSchema)
  .superRefine((baselines, ctx) => {
    const seenMappings = new Set<string>();
    for (const [index, baseline] of baselines.entries()) {
      if (seenMappings.has(baseline.providerMappingId)) {
        ctx.addIssue({
          code: 'custom',
          path: [index, 'providerMappingId'],
          message: `Duplicate release baseline for provider mapping "${baseline.providerMappingId}".`,
        });
      }
      seenMappings.add(baseline.providerMappingId);
    }
  });

const backupDocumentV5Schema = z.object({
  schemaVersion: z.literal(5),
  metadata: z.object({
    createdAt: nonEmptyString,
    appVersion: nonEmptyString,
    deviceName: optionalText,
  }),
  library: z.array(libraryEntrySchema),
  mangaIdentities: z.array(mangaIdentitySchema),
  sourceReferences: z.array(sourceReferenceSchema),
  readerSettings: readerSettingsSchema,
  providerSettings: z.object({ providerSnapshots: z.array(providerSnapshotV5Schema) }),
  themeSettings: themeSettingsSchema,
  themes: themesSchema,
  appSettings: appSettingsBackupSchema,
  categories: z.array(categorySchema).exactOptional(),
  chapters: z.array(backupChapterSchema).exactOptional(),
  chapterReadStates: z.array(chapterReadStateSchema).exactOptional(),
  readingHistory: z.array(readingHistorySchema).exactOptional(),
  migrationHistory: z.array(migrationHistorySchema).exactOptional(),
  savedViews: backupLibraryViewsSchema.exactOptional(),
  releaseEvents: backupReleaseEventsSchema.exactOptional(),
  releaseBaselines: backupReleaseBaselinesSchema.exactOptional(),
});

export interface BackupParseOutcome {
  readonly ok: boolean;
  readonly value?: BackupDocumentV5;
  readonly issues: readonly BackupValidationIssue[];
  readonly refusedSettings: readonly BackupRefusedSetting[];
}

function refusedAppSettings(raw: Record<string, unknown>): BackupRefusedSetting[] {
  const rawSettings = raw['appSettings'];
  if (!isPlainObject(rawSettings)) return [];
  return refusedBackupAppSettingKeys(rawSettings).map((key) => ({
    path: `appSettings.${key}`,
    key,
    reason: 'device_local' as const,
  }));
}

function refusedProviderSettings(
  raw: Record<string, unknown>,
  indexes: readonly number[],
  legacySettingsPath: boolean,
): BackupRefusedSetting[] {
  const providerSettings = raw['providerSettings'];
  if (!isPlainObject(providerSettings)) return [];
  const snapshots = providerSettings['providerSnapshots'];
  if (!Array.isArray(snapshots)) return [];
  const out: BackupRefusedSetting[] = [];
  for (const index of indexes) {
    const snapshot = snapshots[index];
    if (!isPlainObject(snapshot)) continue;
    const settings = snapshot['settings'];
    if (legacySettingsPath) {
      if (isPlainObject(settings)) {
        const hasExplicit = Object.hasOwn(settings, 'contentSelection');
        const legacyAdapted =
          !hasExplicit &&
          Object.hasOwn(settings, 'preferredLanguages') &&
          legacyContentSelection(settings['preferredLanguages']) !== undefined;
        for (const key of Object.keys(settings)) {
          if (key === 'contentSelection') continue;
          if (key === 'preferredLanguages' && legacyAdapted) continue;
          out.push({
            path: `providerSettings.providerSnapshots.${index}.settings.${key}`,
            key,
            reason: 'not_host_allowlisted',
          });
        }
      }
      if (Object.hasOwn(snapshot, 'label')) {
        out.push({
          path: `providerSettings.providerSnapshots.${index}.label`,
          key: 'label',
          reason: 'not_host_allowlisted',
        });
      }
      continue;
    }
    for (const key of Object.keys(snapshot)) {
      if (key === 'providerId' || key === 'contentSelection') continue;
      if (key === 'settings' && isPlainObject(settings)) {
        for (const subkey of Object.keys(settings)) {
          out.push({
            path: `providerSettings.providerSnapshots.${index}.settings.${subkey}`,
            key: subkey,
            reason: 'not_host_allowlisted',
          });
        }
        continue;
      }
      out.push({
        path: `providerSettings.providerSnapshots.${index}.${key}`,
        key,
        reason: 'not_host_allowlisted',
      });
    }
  }
  return out;
}

/** Migrates a parsed v1-v4 document into the canonical v5 model. */
export function adaptLegacyBackupDocument(
  value: z.infer<typeof legacyBackupDocumentSchema>,
  rawInput: Record<string, unknown>,
): BackupParseOutcome {
  const issues: BackupValidationIssue[] = [];
  const refusedSettings: BackupRefusedSetting[] = [
    ...refusedAppSettings(rawInput),
    ...refusedProviderSettings(
      rawInput,
      value.providerSettings.providerSnapshots.map((_, index) => index),
      true,
    ),
  ];

  const providerSnapshots: { providerId: string; contentSelection: ProviderContentSelection }[] =
    [];
  for (const [index, snapshot] of value.providerSettings.providerSnapshots.entries()) {
    const settings = snapshot.settings;
    let selection: ProviderContentSelection | undefined;
    if (Object.hasOwn(settings, 'contentSelection')) {
      const parsed = parseProviderContentSelection(settings['contentSelection']);
      if (parsed === undefined) {
        const path = `providerSettings.providerSnapshots.${index}.settings.contentSelection`;
        issues.push({
          path,
          code: 'backup.invalid',
          message: `${path}: Provider content selection must be inherit, all languages, or a non-empty list of language codes.`,
        });
        continue;
      }
      selection = parsed;
    } else if (Object.hasOwn(settings, 'preferredLanguages')) {
      selection = legacyContentSelection(settings['preferredLanguages']);
    }
    if (selection !== undefined) {
      providerSnapshots.push({ providerId: snapshot.providerId, contentSelection: selection });
    }
  }
  if (issues.length > 0) return { ok: false, issues, refusedSettings };

  const chapters = value.chapters?.map((chapter) => ({
    id: chapter.id,
    mangaId: chapter.mangaId,
    providerMappingId: chapter.providerMappingId,
    ...(chapter.providerId !== undefined ? { providerId: chapter.providerId } : {}),
    providerChapterId: chapter.providerChapterId ?? null,
    releaseId: chapter.releaseId !== undefined ? chapter.releaseId.trim() : null,
    language: normalizeChapterLanguage(chapter.language),
    title: chapter.title,
    index: chapter.index,
    ...(chapter.volume !== undefined ? { volume: chapter.volume } : {}),
    ...(chapter.publishedAt !== undefined ? { publishedAt: chapter.publishedAt } : {}),
    ...(chapter.createdAt !== undefined ? { createdAt: chapter.createdAt } : {}),
    ...(chapter.updatedAt !== undefined ? { updatedAt: chapter.updatedAt } : {}),
  }));

  const sourceReferences = value.installedExtensions.map((extension) =>
    toExtensionSourceReference(extension as unknown as ExtensionInstallMetadata),
  );

  const migrated = {
    schemaVersion: 5 as const,
    metadata: value.metadata,
    library: value.library,
    mangaIdentities: value.mangaIdentities,
    sourceReferences,
    readerSettings: value.readerSettings,
    providerSettings: { providerSnapshots },
    themeSettings: value.themeSettings,
    themes: value.themes,
    ...(value.appSettings !== undefined
      ? { appSettings: shareableAppSettings(value.appSettings) }
      : {}),
    ...(value.categories !== undefined ? { categories: value.categories } : {}),
    ...(chapters !== undefined ? { chapters } : {}),
    ...(value.chapterReadStates !== undefined
      ? { chapterReadStates: value.chapterReadStates }
      : {}),
    ...(value.readingHistory !== undefined ? { readingHistory: value.readingHistory } : {}),
    ...(value.migrationHistory !== undefined ? { migrationHistory: value.migrationHistory } : {}),
  };

  const validated = backupDocumentV5Schema.safeParse(migrated);
  if (!validated.success) {
    return {
      ok: false,
      issues: toBackupValidationIssues(validated.error),
      refusedSettings,
    };
  }
  return {
    ok: true,
    value: validated.data as unknown as BackupDocumentV5,
    issues: [],
    refusedSettings,
  };
}

/** Validates a raw v5 document and collects typed refusals for non-allowlisted settings. */
export function parseV5BackupDocument(input: Record<string, unknown>): BackupParseOutcome {
  const refusedSettings: BackupRefusedSetting[] = [
    ...refusedAppSettings(input),
    ...(Array.isArray(
      (input['providerSettings'] as { readonly providerSnapshots?: unknown } | undefined)
        ?.providerSnapshots,
    )
      ? refusedProviderSettings(
          input,
          (
            input['providerSettings'] as { readonly providerSnapshots: readonly unknown[] }
          ).providerSnapshots.map((_, index) => index),
          false,
        )
      : []),
  ];

  if (Object.hasOwn(input, 'installedExtensions')) {
    const message = 'v5 backups carry sourceReferences, not raw installedExtensions rows.';
    return {
      ok: false,
      issues: [{ path: 'installedExtensions', code: 'backup.invalid', message }],
      refusedSettings,
    };
  }

  const parsed = backupDocumentV5Schema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      issues: toBackupValidationIssues(parsed.error),
      refusedSettings,
    };
  }
  return {
    ok: true,
    value: parsed.data as unknown as BackupDocumentV5,
    issues: [],
    refusedSettings,
  };
}

function toIssuePath(path: readonly PropertyKey[]): string {
  return path.map((segment) => String(segment)).join('.');
}

/** Maps `issue.path` (e.g. `[mangaIdentities, 0, authors]`) into the backup issue path. */
export function toBackupValidationIssues(error: z.ZodError): readonly BackupValidationIssue[] {
  return error.issues.map((issue) => {
    const path = toIssuePath(issue.path);
    const { message } = issue;
    return {
      path,
      code: issueCode(path),
      // Validator-backed fields already carry their path in the message.
      message:
        path.length > 0 && !message.startsWith(`${path}: `) ? `${path}: ${message}` : message,
    };
  });
}

/** Reader-settings issues kept their own code from the per-section validator. */
function issueCode(path: string): string {
  return path.startsWith('readerSettings') ? 'reader.settings.invalid' : 'backup.invalid';
}
