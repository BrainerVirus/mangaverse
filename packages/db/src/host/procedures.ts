import { z } from 'zod';
import {
  LIBRARY_PAGE_MAX,
  READING_HISTORY_CLEAR_PERIODS,
  validateLibraryShelfPredicate,
} from '@app/shared';
import type { AppDrizzleDb } from '../adapter.js';
import type { ProcedureName } from '../procedure-names.js';
import * as sources from '../procedure-sources.js';
import { CHAPTER_WINDOW_MAX } from '../repositories/chapters.js';
import { DOWNLOAD_STATUSES } from '../repositories/downloads.js';
import { runSyncPass } from '../sync/operations.js';
import type { OffQueue } from './serial-queue.js';

// The host's trust boundary (ADR 0001, decision 5): every call's arguments are checked against
// the shape the repository's TypeScript signature promises before it runs. Domain rules stay in
// the repositories, which already answer an invalid value with an `AppResult` error; these
// schemas refuse only what the signature itself rules out.

const text = z.string();
const id = z.string();
const ids = z.array(id);
const count = z.number();
const flag = z.boolean();
const record = z.record(z.string(), z.unknown());
/** Objects a repository validates itself (settings, themes, manifests): shape only. */
const object = z.object({}).loose();
const readerPatch = object.nullable();

const libraryStatus = z.enum(['reading', 'completed', 'on_hold', 'dropped', 'planned']);
const logLevel = z.enum(['info', 'warn', 'error']);
const mangaStatus = z.enum(['ongoing', 'completed', 'hiatus', 'cancelled', 'unknown']);
const contentRating = z.enum(['unknown', 'safe', 'suggestive', 'mature', 'explicit']);
const extensionHealth = z.enum(['ok', 'degraded', 'broken', 'unknown']);
const downloadStatus = z.enum(DOWNLOAD_STATUSES);

const downloadWrite = z.object({
  chapterId: id,
  mangaId: id,
  providerId: text,
  status: downloadStatus,
  pageCount: count.optional(),
  completedPages: count.optional(),
  failedPageIndexes: z.array(count).optional(),
  attempts: count.optional(),
  lastErrorCode: text.nullable().optional(),
  startedAt: text.nullable().optional(),
  completedAt: text.nullable().optional(),
});

const downloadPatch = z.object({
  status: downloadStatus.optional(),
  pageCount: count.optional(),
  completedPages: count.optional(),
  failedPageIndexes: z.array(count).optional(),
  attempts: count.optional(),
  lastErrorCode: text.nullable().optional(),
  startedAt: text.nullable().optional(),
  completedAt: text.nullable().optional(),
});

const libraryEntry = z
  .object({
    id,
    mangaId: id,
    favorite: flag,
    categoryIds: ids,
    status: libraryStatus,
    unreadCount: count,
    chapterCount: count.optional(),
    lastReadChapterId: id.optional(),
    activeProviderMappingId: id.optional(),
    progressPercent: count.optional(),
    notes: text.optional(),
    addedAt: text.optional(),
    updatedAt: text.optional(),
  })
  .loose();

const libraryFilter = z.object({
  query: text.optional(),
  categoryIds: ids.optional(),
  statuses: z.array(libraryStatus).optional(),
  favoritesOnly: flag.optional(),
  providerIds: ids.optional(),
});

const libraryShelfRule = z.discriminatedUnion('field', [
  z.strictObject({ field: z.literal('query'), op: z.literal('contains'), value: text }),
  z.strictObject({
    field: z.literal('category'),
    op: z.enum(['in', 'not_in']),
    values: z.array(id).min(1),
  }),
  z.strictObject({
    field: z.literal('status'),
    op: z.enum(['in', 'not_in']),
    values: z.array(libraryStatus).min(1),
  }),
  z.strictObject({ field: z.literal('favorite'), op: z.literal('is'), value: flag }),
  z.strictObject({
    field: z.literal('provider'),
    op: z.enum(['in', 'not_in']),
    values: z.array(id).min(1),
  }),
  z.strictObject({ field: z.literal('unreadCount'), op: z.enum(['gte', 'lte']), value: count }),
  z.strictObject({ field: z.literal('progress'), op: z.enum(['gte', 'lte']), value: count }),
]);

const libraryShelfPredicate = z
  .strictObject({
    version: z.literal(2),
    match: z.enum(['all', 'any']),
    rules: z.array(libraryShelfRule),
  })
  .superRefine((value, ctx) => {
    // Shape alone is not enough: the shared grammar also bounds numbers, requires integer
    // values and rejects blank query text. Reuse it so the host and app agree on one grammar.
    const result = validateLibraryShelfPredicate(value);
    if (result.ok) return;
    const detailPath = result.error.details?.['path'];
    // The shared validator roots its path at `predicate`; this issue already sits on the
    // predicate property, so drop the shared root instead of repeating `predicate`.
    const segments = typeof detailPath === 'string' ? detailPath.split('.') : [];
    if (segments[0] === 'predicate') segments.shift();
    const path =
      segments.length === 0
        ? undefined
        : segments.map((segment) => (/^\d+$/.test(segment) ? Number(segment) : segment));
    ctx.addIssue({
      code: 'custom',
      message: result.error.message,
      ...(path === undefined ? {} : { path }),
    });
  });

const libraryQuery = z.object({
  filter: libraryFilter.optional(),
  predicate: libraryShelfPredicate.optional(),
  sort: z
    .object({
      key: z.enum([
        'title',
        'last_read',
        'last_updated',
        'date_added',
        'unread',
        'provider',
        'progress',
      ]),
      direction: z.enum(['asc', 'desc']),
    })
    .optional(),
});

const chapterMetadata = z
  .object({
    chapterId: id.optional(),
    mangaId: id,
    providerMappingId: id,
    providerId: text.optional(),
    providerChapterId: text.optional(),
    releaseId: text.optional(),
    language: text.optional(),
    title: text,
    index: count,
    volume: text.optional(),
    publishedAt: text.optional(),
  })
  .loose();

const chapterPage = z
  .object({
    id,
    index: count,
    image: z
      .object({
        url: text,
        width: count.optional(),
        height: count.optional(),
        bytes: count.optional(),
        mimeType: text.optional(),
        locatorExpiresAt: text.optional(),
      })
      .loose(),
    loadFailed: flag.optional(),
    retryCount: count.optional(),
    lastErrorCode: text.optional(),
  })
  .loose();

const chapterReadState = z
  .object({
    chapterId: id,
    mangaId: id,
    providerMappingId: id.optional(),
    progress: z
      .object({
        readPercent: count,
        lastPageIndex: count,
        completed: flag,
        startedAt: text.optional(),
        updatedAt: text.optional(),
      })
      .loose(),
  })
  .loose();

const contentSelection = z.union([
  z.object({ kind: z.literal('all') }),
  z.object({ kind: z.literal('only'), tags: z.array(text) }),
]);

const mangaIdentity = z
  .object({
    id,
    canonicalTitle: text,
    alternativeTitles: z.array(object),
    authors: z.array(object),
    artists: z.array(object),
    tags: z.array(object),
    status: mangaStatus,
    contentRating,
    providerMappings: z.array(object),
    defaultProviderMappingId: id,
    merged: flag,
  })
  .loose();

const extensionInstall = z
  .object({
    id,
    manifest: object,
    sourceUrl: text,
    installedVersion: text,
    enabled: flag,
    installedAt: text,
    state: z.enum(['pending', 'installing', 'installed', 'disabled', 'failed', 'uninstalled']),
    health: extensionHealth,
    warnings: z.array(object),
  })
  .loose();

const migrationRequest = z.object({
  sourceProviderId: text,
  targetProviderId: text,
  selections: z.array(
    z.object({
      mangaId: id,
      targetProviderMangaId: text,
      targetProviderTitle: text.optional(),
    }),
  ),
});

const providerPair = {
  sourceProviderId: text,
  sourceProviderMangaId: text,
  targetProviderId: text,
  targetProviderMangaId: text,
};

const categoryInput = z.object({ name: text, color: text.optional() });

// Sync calls carry no token: on Electron the host owns the service config and the token
// in `sync_state`. The nullable config exists only for the web renderer/tests, which run
// the same operation against their local sql.js database.
const syncServiceConfig = z.object({ url: text, anonKey: text }).loose().nullable();
const syncSignInChoice = z.enum(['upload', 'keep', 'remove-previous']);

/** Arguments after `db`, as a tuple; a trailing optional parameter may be left out. */
export const PROCEDURE_INPUTS: { readonly [K in ProcedureName]: z.ZodType<readonly unknown[]> } = {
  // backup
  exportBackupDocumentV1: z.tuple([
    z.object({ createdAt: text, appVersion: text, deviceName: text.optional() }),
  ]),
  applyBackupRestore: z.tuple([z.unknown()]),
  previewBackupRestore: z.tuple([z.unknown()]),

  // provider migration
  listMigratableLibraryEntries: z.tuple([text]),
  previewProviderMigration: z.tuple([migrationRequest]),
  applyProviderMigration: z.tuple([migrationRequest]),
  rollbackProviderMigration: z.tuple([z.object({ batchId: text })]),
  verifyProviderMigration: z.tuple([
    z.object({
      batchId: text,
      mode: z.enum(['applied', 'rolled_back']).optional(),
      expectations: z
        .array(
          z.object({
            mangaId: id,
            libraryEntryExpected: flag.optional(),
            sourceChapterCount: count.optional(),
            targetChapterCount: count.optional(),
            downloadCount: count.optional(),
            offlineDownloadCount: count.optional(),
            downloadChapterIds: ids.optional(),
            sourceReadStateCount: count.optional(),
            lastReadStatus: z
              .enum([
                'no_source_progress',
                'target_no_chapters',
                'target_missing_chapter',
                'comparable',
              ])
              .optional(),
            lastReadChapterId: id.nullable().optional(),
            lastReadSourceChapterId: id.optional(),
            lastReadSourceReadPercent: count.nullable().optional(),
            lastReadSourceCompleted: flag.optional(),
            lastReadTargetChapterId: id.optional(),
            lastReadTargetReadPercent: count.nullable().optional(),
            lastReadTargetCompleted: flag.optional(),
          }),
        )
        .optional(),
    }),
  ]),

  // cache
  upsertCacheEntry: z.tuple([
    z.object({
      id: id.optional(),
      providerId: text,
      mangaId: text,
      chapterId: text.optional(),
      cacheKind: text,
      sourceUrl: text.optional(),
      mimeType: text.optional(),
      byteSize: count.optional(),
      blobKey: text.optional(),
      metadata: record.nullable().optional(),
    }),
  ]),
  touchCacheEntry: z.tuple([id]),
  getCacheEntryById: z.tuple([id]),
  getCacheEntryByKey: z.tuple([
    z.object({
      providerId: text,
      mangaId: text,
      cacheKind: text,
      chapterId: text.optional(),
    }),
  ]),
  listCacheEntriesForManga: z.tuple([text, text]),
  listCacheEntriesByKind: z.tuple([text]),
  rewriteCacheBlobKeys: z.tuple([z.array(z.object({ id: text, blobKey: text })).max(200_000)]),
  deleteCacheEntry: z.tuple([id]),
  deleteCacheEntries: z.tuple([ids]),
  summarizeCacheStorage: z.tuple([]),
  listCacheBlobKeys: z.tuple([]),
  hasCacheBlobKey: z.tuple([text]),
  listAllCacheEntries: z.tuple([]),
  clearAllCacheEntries: z.tuple([]),

  // downloads
  upsertDownload: z.tuple([downloadWrite]),
  updateDownloadState: z.tuple([id, downloadPatch]),
  getDownload: z.tuple([id]),
  listDownloadsForManga: z.tuple([id]),
  listDownloads: z.tuple([]),
  listActiveDownloads: z.tuple([]),
  listDownloadDetails: z.tuple([]),
  listMangaOfflineSummaries: z.tuple([z.array(id).max(LIBRARY_PAGE_MAX)]),
  removeDownload: z.tuple([id]),

  // chapters
  upsertChapterMetadata: z.tuple([chapterMetadata]),
  upsertChapterWithPages: z.tuple([chapterMetadata.extend({ pages: z.array(chapterPage) })]),
  upsertChaptersBatch: z.tuple([
    z.array(chapterMetadata.extend({ pages: z.array(chapterPage).optional() })).max(10_000),
  ]),
  listChapterHeadersForMapping: z.tuple([id]),
  getChapter: z.tuple([id]),
  getChapterPageLocator: z.tuple([id, z.number().int().nonnegative()]),
  replaceChapterPageLocators: z.tuple([
    id,
    z
      .array(
        z.object({
          pageIndex: z.number().int().nonnegative(),
          pageId: id,
          url: text,
          locatorExpiresAt: text.optional(),
        }),
      )
      .max(10_000),
  ]),
  updateChapterPageDimensions: z.tuple([
    id,
    z
      .array(
        z.object({
          pageIndex: z.number().int().nonnegative(),
          width: z.number().int().positive(),
          height: z.number().int().positive(),
        }),
      )
      .max(10_000),
  ]),
  listChaptersForManga: z.tuple([id]),
  getChapterProviderMappingId: z.tuple([id]),
  // A limit is required and bounded: the host refuses an unbounded chapter load.
  listChapterWindow: z.tuple([
    z.object({
      mangaId: id,
      limit: z.number().int().min(1).max(CHAPTER_WINDOW_MAX),
      afterIndex: count.optional(),
      afterId: id.optional(),
      exactIndex: count.optional(),
      languages: z.array(text).max(32).optional(),
      providerMappingId: id.optional(),
    }),
  ]),
  getChapterRows: z.tuple([ids.max(CHAPTER_WINDOW_MAX * 4)]),

  // diagnostics
  summarizeLocalDatabase: z.tuple([]),

  // extension logs
  appendExtensionLog: z.tuple([
    z.object({
      providerId: text,
      level: logLevel,
      code: text,
      message: text,
      details: record.optional(),
      createdAt: text.optional(),
    }),
  ]),
  listExtensionLogs: z.tuple([
    z
      .object({
        providerId: text.optional(),
        level: logLevel.optional(),
        codePrefix: text.optional(),
        limit: count.optional(),
      })
      .optional(),
  ]),
  clearExtensionLogs: z.tuple([text.optional()]),
  countExtensionLogs: z.tuple([
    z.object({ providerId: text.optional(), level: logLevel.optional() }).optional(),
  ]),

  // extensions
  listInstalledExtensions: z.tuple([]),
  upsertInstalledExtension: z.tuple([extensionInstall]),
  updateInstalledExtensionHealth: z.tuple([id, extensionHealth]),
  listExtensionRegistries: z.tuple([]),
  upsertExtensionRegistry: z.tuple([
    z.object({
      id: id.optional(),
      name: text,
      registryUrl: text,
      description: text.optional(),
    }),
  ]),
  deleteInstalledExtension: z.tuple([id]),

  // identities
  getMangaIdentities: z.tuple([ids]),
  getMangaIdentity: z.tuple([id]),
  listMangaTagLabels: z.tuple([id]),
  createMangaIdentityWithInitialMapping: z.tuple([
    z.object({
      canonicalTitle: text,
      status: mangaStatus,
      contentRating,
      providerId: text,
      providerMangaId: text,
      language: text.optional(),
    }),
  ]),
  addProviderMapping: z.tuple([
    z.object({
      mangaId: id,
      providerId: text,
      providerMangaId: text,
      providerTitle: text.optional(),
      providerUrl: text.optional(),
    }),
  ]),
  setDefaultProviderMapping: z.tuple([id, id]),
  setPreferredChapterSource: z.tuple([id, id.optional()]),
  setMangaChapterSelection: z.tuple([id, contentSelection.optional()]),
  setMangaCoverOverride: z.tuple([id, text.optional()]),
  markIdentityMerged: z.tuple([id, ids]),
  clearIdentityMergeMetadata: z.tuple([id]),
  listMangaIdentities: z.tuple([]),
  upsertMangaIdentity: z.tuple([mangaIdentity]),

  // identity merge
  listIdentityMatchProfiles: z.tuple([]),
  previewMergeMangaIdentities: z.tuple([id, id]),
  mergeMangaIdentities: z.tuple([z.object({ targetId: id, sourceId: id })]),
  previewUnmergeProviderMapping: z.tuple([id, id]),
  unmergeProviderMapping: z.tuple([z.object({ mangaId: id, mappingId: id })]),

  // library activity
  getLibraryChapterStats: z.tuple([
    z.array(libraryEntry),
    z.array(text).optional(),
    z.record(id, z.array(text)).optional(),
  ]),
  recomputeLibraryUnreadCounts: z.tuple([z.array(libraryEntry)]),
  getLibraryEntryUnreadCount: z.tuple([libraryEntry]),

  // library
  toLibraryEntry: z.tuple([z.object({ id, mangaId: id }).loose()]),
  listLibraryCategories: z.tuple([]),
  listLibraryEntries: z.tuple([libraryQuery.optional()]),
  // Both overview shelves are top-N queries; the host never reads the whole library for them.
  listLibraryContinueReading: z.tuple([
    z.object({
      filter: libraryQuery.shape.filter,
      predicate: libraryShelfPredicate.optional(),
      limit: z.number().int().min(0),
    }),
  ]),
  listLibraryRecentlyUpdated: z.tuple([
    z.object({
      filter: libraryQuery.shape.filter,
      predicate: libraryShelfPredicate.optional(),
      limit: z.number().int().min(0),
    }),
  ]),
  // A page is required and bounded: the host refuses an unbounded library load from a window.
  listLibraryEntryPage: z.tuple([
    z.object({
      filter: libraryQuery.shape.filter,
      predicate: libraryShelfPredicate.optional(),
      sort: libraryQuery.shape.sort,
      entryIds: ids.max(LIBRARY_PAGE_MAX).optional(),
      // Zero asks for the total alone; the maximum keeps one call from loading the library.
      limit: z.number().int().min(0).max(LIBRARY_PAGE_MAX),
      offset: z.number().int().min(0).optional(),
    }),
  ]),
  listRecentlyReadLibraryEntries: z.tuple([count]),
  listLibraryProviderIds: z.tuple([]),
  listProviderAffectedTitles: z.tuple([text]),
  addLibraryEntry: z.tuple([z.object({ mangaId: id, status: libraryStatus, id: id.optional() })]),
  removeLibraryEntry: z.tuple([id]),
  restoreLibraryEntry: z.tuple([
    z.object({
      id,
      mangaId: id,
      favorite: flag,
      categoryIds: ids,
      status: libraryStatus,
      unreadCount: count,
      lastReadChapterId: id.optional(),
      activeProviderMappingId: id.optional(),
      progressPercent: z.number().optional(),
      notes: z.string().optional(),
      addedAt: z.string().optional(),
    }),
  ]),
  setLibraryEntryFavorite: z.tuple([id, flag]),
  setLibraryEntryCategories: z.tuple([id, ids]),
  setLibraryEntryActiveProviderMapping: z.tuple([id, id.optional()]),
  createLibraryCategory: z.tuple([categoryInput]),
  updateLibraryCategory: z.tuple([id, categoryInput]),
  deleteLibraryCategory: z.tuple([id]),
  setLibraryCategoryPinned: z.tuple([id, flag]),
  reorderLibraryCategories: z.tuple([ids]),
  addLibraryEntriesToCategories: z.tuple([ids, ids]),
  removeLibraryEntriesFromCategories: z.tuple([ids, ids]),
  setLibraryEntriesStatus: z.tuple([ids, libraryStatus]),
  setLibraryEntriesFavorite: z.tuple([ids, flag]),
  listLibraryViews: z.tuple([]),
  createLibraryView: z.tuple([
    z.object({
      name: text,
      filter: record.optional(),
      predicate: object.optional(),
    }),
  ]),
  updateLibraryView: z.tuple([
    id,
    z.object({
      name: text,
      filter: record.optional(),
      predicate: object.optional(),
    }),
  ]),
  renameLibraryView: z.tuple([id, z.object({ name: text })]),
  deleteLibraryView: z.tuple([id]),
  getLibraryEntry: z.tuple([id]),
  getLibraryEntryForManga: z.tuple([id]),
  updateLibraryEntryReadingProgress: z.tuple([
    z.object({
      mangaId: id,
      chapterId: id,
      progressPercent: count,
      updatedAt: text.optional(),
    }),
  ]),

  // migration history
  recordMigrationHistory: z.tuple([
    z.object({
      mangaId: id,
      ...providerPair,
      batchId: text.optional(),
      previousDefaultMappingId: id.optional(),
      previousActiveMappingId: id.optional(),
      notes: text.optional(),
    }),
  ]),
  findMigrationHistoryByProviders: z.tuple([z.object(providerPair)]),
  listMigrationHistory: z.tuple([count.optional()]),
  listMigrationHistoryByBatch: z.tuple([text]),

  // progress ordering
  getChapterReadStateOrdering: z.tuple([id]),
  getLibraryResumeOrdering: z.tuple([id]),

  // reading recap
  getReadingRecap: z.tuple([
    z.object({
      period: z.enum(['week', 'month']),
      timeZone: text.min(1).max(64).optional(),
      now: text.max(64).optional(),
    }),
  ]),

  // release radar (W4.4/B1)
  recordReleaseEvents: z.tuple([
    z.object({
      mangaId: id,
      chapterIds: ids,
      providerId: text.optional(),
      detectedAt: text.optional(),
    }),
  ]),
  listReleaseEvents: z.tuple([]),
  listActiveReleaseEvents: z.tuple([]),
  countUnseenReleaseEvents: z.tuple([]),
  markReleaseEventsSeen: z.tuple([
    z.object({
      eventIds: ids.optional(),
      seenAt: text.optional(),
    }),
  ]),
  dismissReleaseEvent: z.tuple([id, text.optional()]),
  pruneReleaseEvents: z.tuple([z.object({ now: text.optional() })]),
  ensureReleaseBaseline: z.tuple([
    z.object({
      mangaId: id,
      providerMappingId: id,
      baselinedAt: text.optional(),
    }),
  ]),
  getReleaseBaseline: z.tuple([z.object({ mangaId: id, providerMappingId: id })]),
  listReleaseBaselines: z.tuple([]),
  clearReleaseBaselinesForManga: z.tuple([id]),
  clearReleaseBaselinesForMapping: z.tuple([id]),

  // read state
  upsertChapterReadState: z.tuple([chapterReadState]),
  refreshLibraryUnreadCount: z.tuple([id, id.optional()]),
  refreshLibraryUnreadCountForChapter: z.tuple([id]),
  setChapterCompleted: z.tuple([id, flag]),
  markPreviousChaptersCompleted: z.tuple([id]),
  getChapterReadState: z.tuple([id]),
  listChapterReadStates: z.tuple([]),
  listChapterReadStatesForManga: z.tuple([id]),
  appendReadingHistory: z.tuple([
    z.object({
      mangaId: id,
      chapterId: id,
      providerMappingId: id.optional(),
      readAt: text.optional(),
    }),
  ]),
  listRecentReadingHistory: z.tuple([count]),
  listReadingHistory: z.tuple([]),
  queryReadingHistory: z.union([
    z.tuple([]),
    z.tuple([
      z
        .object({
          query: text.optional(),
          timeZone: text.optional(),
          limit: count.optional(),
          offset: count.optional(),
        })
        .optional(),
    ]),
  ]),
  deleteReadingHistoryEntries: z.tuple([ids]),
  restoreReadingHistoryEntries: z.tuple([
    z.array(
      z.object({
        id,
        mangaId: id,
        chapterId: id,
        readAt: text,
        providerMappingId: id.optional(),
      }),
    ),
  ]),
  clearReadingHistory: z.tuple([
    z.object({
      period: z.enum(READING_HISTORY_CLEAR_PERIODS),
      timeZone: text.optional(),
      now: text.optional(),
    }),
  ]),

  // search history
  appendSearchHistory: z.tuple([z.object({ query: text, providerId: text.optional() })]),
  listSearchHistory: z.tuple([count]),
  upsertSavedSearch: z.tuple([
    z.object({ id: id.optional(), name: text, query: text, filter: record.optional() }),
  ]),
  listSavedSearches: z.tuple([]),
  removeSavedSearch: z.tuple([id]),
  countSearchHistory: z.tuple([]),
  countSavedSearches: z.tuple([]),
  clearSearchHistory: z.tuple([]),

  // settings
  changeReaderSettings: z.tuple([
    z.discriminatedUnion('scope', [
      z.strictObject({ scope: z.literal('global'), patch: readerPatch }),
      z.strictObject({ scope: z.literal('title'), mangaId: id, patch: readerPatch }),
    ]),
  ]),
  getTitleReaderSettings: z.tuple([id]),
  getTitleReaderSettingsLayers: z.tuple([id]),
  upsertTitleReaderSettings: z.tuple([id, object]),
  resetTitleReaderSettings: z.tuple([id]),
  getReaderSettings: z.tuple([]),
  upsertReaderSettings: z.tuple([object]),
  getThemeSettings: z.tuple([]),
  upsertThemeSettings: z.tuple([object]),
  getAppSettings: z.tuple([]),
  seedContentLanguages: z.tuple([z.array(z.string())]),
  upsertAppSettings: z.tuple([object]),
  getAppSetting: z.tuple([text]),
  upsertAppSetting: z.tuple([text, z.unknown()]),
  getOnboardingCompleted: z.tuple([]),
  markOnboardingCompleted: z.tuple([count.optional()]),
  deleteAppSetting: z.tuple([text]),
  getProviderSettingsRecord: z.tuple([text]),
  upsertProviderSettingsRecord: z.tuple([
    z.object({ providerId: text, label: text.optional(), settings: record }),
  ]),

  // themes
  listThemeDefinitions: z.tuple([]),
  getThemeDefinition: z.tuple([text]),
  upsertThemeDefinition: z.tuple([object]),
  deleteThemeDefinition: z.tuple([text]),

  // sync (#459)
  getSyncOverview: z.tuple([flag]),
  requestSyncSignInCode: z.tuple([syncServiceConfig, z.object({ email: text })]),
  beginSyncSignIn: z.tuple([
    syncServiceConfig,
    z.union([z.object({ email: text, code: text }), z.object({ invite: text })]),
  ]),
  completeSyncSignIn: z.tuple([
    syncServiceConfig,
    syncSignInChoice,
    count.optional(),
    z.uuid().optional(),
  ]),
  runSyncPass: z.tuple([syncServiceConfig, count.optional()]),
  listSyncSessions: z.tuple([syncServiceConfig, count.optional()]),
  revokeSyncSessionByRef: z.tuple([syncServiceConfig, text, count.optional()]),
  renameSyncSession: z.tuple([syncServiceConfig, text, count.optional()]),
  deleteSyncData: z.tuple([syncServiceConfig, count.optional()]),
  readSyncGatewayAccess: z.tuple([syncServiceConfig, count.optional()]),
  fetchSourceCatalog: z.tuple([
    syncServiceConfig,
    z.object({
      channel: z.enum(['stable', 'nightly']),
      knownRevision: z.number().int().min(1).optional(),
      refreshToken: flag.optional(),
    }),
    count.optional(),
  ]),
  signOutSync: z.tuple([z.strictObject({ previewId: z.uuid() }).optional()]),
  removeLocalSyncData: z.tuple([]),
  restoreSyncAfterGenerationStop: z.tuple([syncServiceConfig, count.optional()]),
  readSyncKeyOverview: z.tuple([syncServiceConfig, count.optional()]),
  setUpSyncKey: z.tuple([syncServiceConfig, count.optional()]),
  openSyncKey: z.tuple([syncServiceConfig, text, count.optional()]),
  createSyncTransferCode: z.tuple([syncServiceConfig, count.optional()]),
  revokeSyncTransferCode: z.tuple([syncServiceConfig, z.uuid(), count.optional()]),
  openSyncKeyWithTransferCode: z.tuple([syncServiceConfig, text, count.optional()]),
  startOverSyncKey: z.tuple([syncServiceConfig, count.optional()]),
  cancelSyncStartOver: z.tuple([syncServiceConfig, count.optional()]),
  changeSyncKey: z.tuple([syncServiceConfig, count.optional()]),
};

/**
 * Procedures that mostly wait for the network. A host starts one after the calls sent
 * before it, but does not make later calls wait for it, so a slow connection never holds
 * up local reads. Such a procedure must be safe to interleave with any other.
 */
export const BACKGROUND_PROCEDURES: ReadonlySet<string> = new Set<ProcedureName>([
  'fetchSourceCatalog',
]);

type Procedure = (db: AppDrizzleDb, ...args: readonly unknown[]) => Promise<unknown>;

/**
 * Procedures that work on the database and wait for the network by turns. A host lets other
 * calls run only during the waits, so the work between them needs no more care than any
 * other call's; what was read before a wait has to be checked again after it.
 */
const IN_TURNS: Partial<Record<ProcedureName, (offQueue: OffQueue) => Procedure>> = {
  runSyncPass: (offQueue) => (db, config, now) =>
    runSyncPass(
      db,
      config as Parameters<typeof runSyncPass>[1],
      now as number | undefined,
      offQueue,
    ),
};

export interface ProcedureSpec {
  readonly input: z.ZodType<readonly unknown[]>;
  readonly run: Procedure;
  /** Set when the procedure waits for the network off the queue; hosts then call this one. */
  readonly inTurns?: (offQueue: OffQueue) => Procedure;
}

/** The procedures a window may call, by name. `withTransaction` is not one: it stays here. */
export const PROCEDURES: ReadonlyMap<string, ProcedureSpec> = new Map(
  (Object.keys(PROCEDURE_INPUTS) as ProcedureName[]).map((name) => [
    name,
    {
      input: PROCEDURE_INPUTS[name],
      run: sources[name] as unknown as Procedure,
      ...(IN_TURNS[name] === undefined ? {} : { inTurns: IN_TURNS[name] }),
    },
  ]),
);
