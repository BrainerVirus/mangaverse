import type { ContentSelection, ThemeDefinition } from '@app/shared';
import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

/** Single global reader settings row. */
export const readerPreferences = sqliteTable('reader_preferences', {
  id: text('id').primaryKey(),
  settingsJson: text('settings_json', { mode: 'json' }).notNull().$type<Record<string, unknown>>(),
  updatedAt: text('updated_at'),
});

export const themePreferences = sqliteTable('theme_preferences', {
  id: text('id').primaryKey(),
  /** Stores the selected themeId; built-in preset ids were carried over unchanged. */
  presetId: text('preset_id').notNull(),
  dark: integer('dark', { mode: 'boolean' }).notNull(),
  /** `light` | `dark` | `system`; null follows the `dark` flag. Unknown values read as unset. */
  appearance: text('appearance'),
  /** `auto` or a theme pet id; null (or an unknown value) follows the active theme. */
  pet: text('pet'),
  /** `theme-pets` | `broken-koma` | `hanko-kun`; null (or unknown) is Sumi & the Theme Pets. */
  statusStyle: text('status_style'),
  /** `peek-blink` | `panel-slide` | `stamp-impact`; null (or unknown) is Peek & Blink. */
  statusAnimation: text('status_animation'),
  updatedAt: text('updated_at'),
});

/** Custom themes only; built-in presets resolve from code. */
export const themes = sqliteTable('themes', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  definitionJson: text('definition_json', { mode: 'json' }).notNull().$type<ThemeDefinition>(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const appSettings = sqliteTable('app_settings', {
  key: text('key').primaryKey(),
  valueJson: text('value_json', { mode: 'json' }).notNull().$type<unknown>(),
  updatedAt: text('updated_at'),
});

export const providerSettings = sqliteTable('provider_settings', {
  providerId: text('provider_id').primaryKey(),
  label: text('label'),
  settingsJson: text('settings_json', { mode: 'json' }).notNull().$type<Record<string, unknown>>(),
  updatedAt: text('updated_at'),
});

export const mangaIdentities = sqliteTable(
  'manga_identities',
  {
    id: text('id').primaryKey(),
    canonicalTitle: text('canonical_title').notNull(),
    status: text('status').notNull(),
    contentRating: text('content_rating').notNull(),
    language: text('language'),
    description: text('description'),
    coverImageUrl: text('cover_image_url'),
    merged: integer('merged', { mode: 'boolean' }).notNull().default(false),
    mergedFromIdsJson: text('merged_from_ids_json', { mode: 'json' }).$type<string[] | null>(),
    userOverridesJson: text('user_overrides_json', { mode: 'json' }).$type<Record<
      string,
      unknown
    > | null>(),
    defaultProviderMappingId: text('default_provider_mapping_id').notNull(),
    preferredChapterSourceId: text('preferred_chapter_source_id'),
    /** The title's own chapter languages; null follows the source and app settings. */
    chapterSelectionJson: text('chapter_selection_json', {
      mode: 'json',
    }).$type<ContentSelection | null>(),
    /** The year the series started and its audience, as the source says; null when it has not. */
    releaseYear: integer('release_year'),
    demographic: text('demographic'),
    /** The number of the last chapter there will ever be. */
    finalChapter: text('final_chapter'),
    createdAt: text('created_at'),
    updatedAt: text('updated_at'),
  },
  (t) => [
    index('manga_identities_default_mapping_idx').on(t.defaultProviderMappingId),
    index('manga_identities_canonical_title_idx').on(t.canonicalTitle),
  ],
);

export const mangaProviderMappings = sqliteTable(
  'manga_provider_mappings',
  {
    id: text('id').primaryKey(),
    mangaId: text('manga_id')
      .notNull()
      .references(() => mangaIdentities.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    providerId: text('provider_id').notNull(),
    providerMangaId: text('provider_manga_id').notNull(),
    providerTitle: text('provider_title'),
    providerUrl: text('provider_url'),
    lastSyncedAt: text('last_synced_at'),
    /** The chapter languages the source says the title has; null when it has not said. */
    availableLanguagesJson: text('available_languages_json', { mode: 'json' }).$type<
      readonly string[]
    >(),
  },
  (t) => [
    uniqueIndex('manga_provider_mappings_provider_remote_uidx').on(t.providerId, t.providerMangaId),
    index('manga_provider_mappings_manga_idx').on(t.mangaId),
    index('manga_provider_mappings_provider_manga_idx').on(t.providerId, t.mangaId),
  ],
);

export const mangaTitles = sqliteTable(
  'manga_titles',
  {
    id: text('id').primaryKey(),
    mangaId: text('manga_id')
      .notNull()
      .references(() => mangaIdentities.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    locale: text('locale'),
    value: text('value').notNull(),
  },
  (t) => [index('manga_titles_manga_idx').on(t.mangaId)],
);

export const mangaPeople = sqliteTable(
  'manga_people',
  {
    id: text('id').primaryKey(),
    mangaId: text('manga_id')
      .notNull()
      .references(() => mangaIdentities.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    name: text('name').notNull(),
    role: text('role'),
    kind: text('kind').notNull(),
  },
  (t) => [index('manga_people_manga_idx').on(t.mangaId)],
);

export const mangaTags = sqliteTable('manga_tags', {
  id: text('id').primaryKey(),
  label: text('label').notNull(),
  namespace: text('namespace'),
});

export const mangaTagMemberships = sqliteTable(
  'manga_tag_memberships',
  {
    mangaId: text('manga_id')
      .notNull()
      .references(() => mangaIdentities.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    tagId: text('tag_id')
      .notNull()
      .references(() => mangaTags.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.mangaId, t.tagId] }),
    index('manga_tag_memberships_tag_idx').on(t.tagId),
  ],
);

export const categories = sqliteTable('categories', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  color: text('color'),
  pinned: integer('pinned', { mode: 'boolean' }).notNull().default(false),
  sortIndex: integer('sort_index'),
  createdAt: text('created_at'),
  updatedAt: text('updated_at'),
});

/**
 * Saved library views (W4.3/Q7, owner decision O8d): named local-only filter
 * predicates, separate from categories. Never synced; included in backups.
 * `filterJson` stores the versioned predicate wrapper; corrupt rows are skipped.
 */
export const libraryViews = sqliteTable('library_views', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  // Plain text on purpose: the repository parses with the bounded, non-throwing
  // parser so one corrupt row is skipped instead of breaking the whole list.
  filterJson: text('filter_json').notNull().$type<string>(),
  sortIndex: integer('sort_index').notNull().default(0),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const libraryEntries = sqliteTable(
  'library_entries',
  {
    id: text('id').primaryKey(),
    mangaId: text('manga_id')
      .notNull()
      .references(() => mangaIdentities.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    favorite: integer('favorite', { mode: 'boolean' }).notNull().default(false),
    status: text('status').notNull(),
    unreadCount: integer('unread_count').notNull().default(0),
    lastReadChapterId: text('last_read_chapter_id'),
    activeProviderMappingId: text('active_provider_mapping_id'),
    progressPercent: real('progress_percent'),
    notes: text('notes'),
    addedAt: text('added_at'),
    updatedAt: text('updated_at'),
  },
  (t) => [
    uniqueIndex('library_entries_manga_unique_idx').on(t.mangaId),
    // The library page filters and sorts in SQL; these cover its searchable predicates.
    // 0010 drops the single-column indexes that never served a plan.
    index('library_entries_favorite_added_idx').on(t.favorite, t.addedAt),
    index('library_entries_status_added_idx').on(t.status, t.addedAt),
  ],
);

export const libraryCategoryMemberships = sqliteTable(
  'library_category_memberships',
  {
    libraryEntryId: text('library_entry_id')
      .notNull()
      .references(() => libraryEntries.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    categoryId: text('category_id')
      .notNull()
      .references(() => categories.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.libraryEntryId, t.categoryId] }),
    index('library_category_memberships_category_entry_idx').on(t.categoryId, t.libraryEntryId),
  ],
);

export const chapters = sqliteTable(
  'chapters',
  {
    id: text('id').primaryKey(),
    mangaId: text('manga_id')
      .notNull()
      .references(() => mangaIdentities.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    providerMappingId: text('provider_mapping_id')
      .notNull()
      .references(() => mangaProviderMappings.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    providerId: text('provider_id'),
    providerChapterId: text('provider_chapter_id'),
    /**
     * Stable provider release identity within this mapping (S8). A row matched
     * by release keeps its local id and progress; `NULL` marks an unresolved
     * legacy row whose provider did not record one.
     */
    releaseId: text('release_id'),
    /** Canonical content language; `und` when the source does not say. */
    language: text('language').notNull().default('und'),
    title: text('title').notNull(),
    chapterIndex: integer('chapter_index').notNull(),
    volume: text('volume'),
    publishedAt: text('published_at'),
    createdAt: text('created_at'),
    updatedAt: text('updated_at'),
  },
  (t) => [
    // Identity is the release, not the number: equal numbers are legal rows.
    uniqueIndex('chapters_mapping_release_uidx')
      .on(t.providerMappingId, t.releaseId)
      .where(sql`${t.releaseId} IS NOT NULL`),
    index('chapters_manga_idx').on(t.mangaId),
    // Unread counts group a page's titles per provider mapping.
    index('chapters_manga_mapping_idx').on(t.mangaId, t.providerMappingId),
    // Deterministic order and tuple-seek windows: index, then id.
    index('chapters_mapping_index_id_idx').on(t.providerMappingId, t.chapterIndex, t.id),
    index('chapters_manga_index_id_idx').on(t.mangaId, t.chapterIndex, t.id),
    // Content-language filters per mapping.
    index('chapters_mapping_language_idx').on(t.providerMappingId, t.language),
  ],
);

/**
 * Release radar inbox (W4.4/B1): durable new-chapter events discovered by a
 * user-triggered update check. Local-only (never synced), included in backups.
 * `chapterId` is unique so re-checking a release keeps the original event.
 */
export const releaseEvents = sqliteTable(
  'release_events',
  {
    id: text('id').primaryKey(),
    mangaId: text('manga_id')
      .notNull()
      .references(() => mangaIdentities.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    chapterId: text('chapter_id')
      .notNull()
      .references(() => chapters.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    providerId: text('provider_id'),
    detectedAt: text('detected_at').notNull(),
    seenAt: text('seen_at'),
    dismissedAt: text('dismissed_at'),
  },
  (t) => [
    uniqueIndex('release_events_chapter_uidx').on(t.chapterId),
    index('release_events_manga_idx').on(t.mangaId),
    index('release_events_active_idx')
      .on(t.seenAt, t.detectedAt)
      .where(sql`${t.dismissedAt} IS NULL`),
    index('release_events_detected_idx').on(t.detectedAt),
    index('release_events_dismissed_idx').on(t.dismissedAt),
  ],
);

/**
 * Release radar baseline (W4.4/B1): one durable row per provider mapping check
 * context. The first successful update check for a mapping seeds it without
 * recording events; later checks record only genuinely new chapters. Local-only
 * (never synced), included in backups, and cascades with its title or mapping.
 */
export const releaseBaselines = sqliteTable(
  'release_baselines',
  {
    providerMappingId: text('provider_mapping_id')
      .primaryKey()
      .notNull()
      .references(() => mangaProviderMappings.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    mangaId: text('manga_id')
      .notNull()
      .references(() => mangaIdentities.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    baselinedAt: text('baselined_at').notNull(),
  },
  (t) => [index('release_baselines_manga_idx').on(t.mangaId)],
);

export const chapterPages = sqliteTable(
  'chapter_pages',
  {
    id: text('id').primaryKey(),
    chapterId: text('chapter_id')
      .notNull()
      .references(() => chapters.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    pageIndex: integer('page_index').notNull(),
    imageUrl: text('image_url').notNull(),
    imageReferer: text('image_referer'),
    locatorExpiresAt: text('locator_expires_at'),
    width: integer('width'),
    height: integer('height'),
    bytes: integer('bytes'),
    mimeType: text('mime_type'),
    loadFailed: integer('load_failed', { mode: 'boolean' }),
    retryCount: integer('retry_count'),
    lastErrorCode: text('last_error_code'),
  },
  (t) => [
    index('chapter_pages_chapter_idx').on(t.chapterId),
    // Stable page identity: one locator row per chapter release and page index.
    uniqueIndex('chapter_pages_chapter_index_uidx').on(t.chapterId, t.pageIndex),
  ],
);

export const chapterReadState = sqliteTable(
  'chapter_read_state',
  {
    chapterId: text('chapter_id').primaryKey(),
    mangaId: text('manga_id')
      .notNull()
      .references(() => mangaIdentities.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    providerMappingId: text('provider_mapping_id'),
    readPercent: real('read_percent').notNull(),
    lastPageIndex: integer('last_page_index').notNull(),
    completed: integer('completed', { mode: 'boolean' }).notNull(),
    startedAt: text('started_at'),
    updatedAt: text('updated_at'),
  },
  (t) => [
    index('chapter_read_state_manga_chapter_idx').on(t.mangaId, t.chapterId),
    // "Last read" ranks a title by its newest progress event.
    index('chapter_read_state_manga_updated_idx').on(t.mangaId, t.updatedAt),
  ],
);

export const readingHistory = sqliteTable(
  'reading_history',
  {
    id: text('id').primaryKey(),
    mangaId: text('manga_id')
      .notNull()
      .references(() => mangaIdentities.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    chapterId: text('chapter_id').notNull(),
    readAt: text('read_at').notNull(),
    providerMappingId: text('provider_mapping_id'),
  },
  (t) => [
    index('reading_history_read_at_idx').on(t.readAt),
    index('reading_history_chapter_read_at_idx').on(t.chapterId, t.readAt),
    index('reading_history_manga_read_at_idx').on(t.mangaId, t.readAt),
  ],
);

export const extensionRegistries = sqliteTable('extension_registries', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  registryUrl: text('registry_url').notNull(),
  description: text('description'),
  createdAt: text('created_at'),
  updatedAt: text('updated_at'),
});

export const installedExtensions = sqliteTable('installed_extensions', {
  id: text('id').primaryKey(),
  manifestJson: text('manifest_json', { mode: 'json' }).notNull().$type<Record<string, unknown>>(),
  sourceUrl: text('source_url').notNull(),
  manifestUrl: text('manifest_url'),
  registryUrl: text('registry_url'),
  checksum: text('checksum'),
  installedVersion: text('installed_version').notNull(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull(),
  installedAt: text('installed_at').notNull(),
  updatedAt: text('updated_at'),
  state: text('state').notNull(),
  health: text('health').notNull(),
  warningsJson: text('warnings_json', { mode: 'json' }).notNull().$type<unknown[]>(),
});

export const migrationJobs = sqliteTable('migration_jobs', {
  id: text('id').primaryKey(),
  status: text('status').notNull(),
  payloadJson: text('payload_json', { mode: 'json' }),
  createdAt: text('created_at'),
  updatedAt: text('updated_at'),
});

export const migrationHistory = sqliteTable(
  'migration_history',
  {
    id: text('id').primaryKey(),
    sourceProviderId: text('source_provider_id').notNull(),
    sourceProviderMangaId: text('source_provider_manga_id').notNull(),
    targetProviderId: text('target_provider_id').notNull(),
    targetProviderMangaId: text('target_provider_manga_id').notNull(),
    mangaId: text('manga_id')
      .notNull()
      .references(() => mangaIdentities.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    completedAt: text('completed_at').notNull(),
    notes: text('notes'),
    /** One id per apply call so undo targets that batch, not the latest by title. */
    batchId: text('batch_id'),
    previousDefaultMappingId: text('previous_default_mapping_id'),
    previousActiveMappingId: text('previous_active_mapping_id'),
  },
  (t) => [
    index('migration_history_providers_idx').on(
      t.sourceProviderId,
      t.sourceProviderMangaId,
      t.targetProviderId,
      t.targetProviderMangaId,
    ),
    index('migration_history_batch_idx').on(t.batchId),
    index('migration_history_manga_idx').on(t.mangaId),
  ],
);

export const trackingLinks = sqliteTable(
  'tracking_links',
  {
    id: text('id').primaryKey(),
    mangaId: text('manga_id')
      .notNull()
      .references(() => mangaIdentities.id, { onDelete: 'cascade', onUpdate: 'cascade' }),
    service: text('service').notNull(),
    externalId: text('external_id').notNull(),
    externalUrl: text('external_url'),
    lastSyncedAt: text('last_synced_at'),
  },
  (t) => [index('tracking_links_manga_idx').on(t.mangaId)],
);

export const searchHistory = sqliteTable(
  'search_history',
  {
    id: text('id').primaryKey(),
    query: text('query').notNull(),
    searchedAt: text('searched_at').notNull(),
    providerId: text('provider_id'),
  },
  (t) => [index('search_history_query_time_idx').on(t.query, t.searchedAt)],
);

export const savedSearches = sqliteTable('saved_searches', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  query: text('query').notNull(),
  filterJson: text('filter_json', { mode: 'json' }).$type<Record<string, unknown> | null>(),
  createdAt: text('created_at'),
});

export const cacheEntries = sqliteTable(
  'cache_entries',
  {
    id: text('id').primaryKey(),
    providerId: text('provider_id').notNull(),
    mangaId: text('manga_id').notNull(),
    chapterId: text('chapter_id'),
    cacheKind: text('cache_kind').notNull(),
    lastAccessAt: text('last_access_at').notNull(),
    sourceUrl: text('source_url'),
    mimeType: text('mime_type'),
    byteSize: integer('byte_size').notNull().default(0),
    blobKey: text('blob_key'),
    metadataJson: text('metadata_json', { mode: 'json' }).$type<Record<string, unknown> | null>(),
  },
  (t) => [
    index('cache_entries_provider_manga_chapter_access_idx').on(
      t.providerId,
      t.mangaId,
      t.chapterId,
      t.lastAccessAt,
    ),
    index('cache_entries_kind_access_idx').on(t.cacheKind, t.lastAccessAt),
  ],
);

/**
 * One explicit chapter download (#222). A download is separate from the page cache: its
 * pages are stored with the `download` retention, which eviction never removes. Byte sizes
 * are not duplicated here; they are summed from the download-retained `cache_entries`.
 */
export const downloads = sqliteTable(
  'downloads',
  {
    chapterId: text('chapter_id').primaryKey(),
    mangaId: text('manga_id').notNull(),
    providerId: text('provider_id').notNull(),
    /** queued | downloading | complete | failed | partial | cancelled */
    status: text('status').notNull(),
    pageCount: integer('page_count').notNull().default(0),
    completedPages: integer('completed_pages').notNull().default(0),
    failedPageIndexesJson: text('failed_page_indexes_json', { mode: 'json' }).$type<
      number[] | null
    >(),
    attempts: integer('attempts').notNull().default(0),
    lastErrorCode: text('last_error_code'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
    startedAt: text('started_at'),
    completedAt: text('completed_at'),
  },
  (t) => [index('downloads_manga_idx').on(t.mangaId), index('downloads_status_idx').on(t.status)],
);

export const syncState = sqliteTable('sync_state', {
  key: text('key').primaryKey(),
  valueJson: text('value_json', { mode: 'json' }).notNull().$type<unknown>(),
  updatedAt: text('updated_at'),
});

/** One pending local change, written with the change and removed once acknowledged. */
export const syncOutbox = sqliteTable(
  'sync_outbox',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    collection: text('collection').notNull(),
    recordKey: text('record_key').notNull(),
    field: text('field'),
    hlc: text('hlc').notNull(),
    deviceId: text('device_id').notNull(),
    op: text('op').notNull(),
    payloadJson: text('payload_json', { mode: 'json' }).$type<unknown>(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('sync_outbox_record_uidx').on(t.accountId, t.collection, t.recordKey, t.field),
    index('sync_outbox_account_created_idx').on(t.accountId, t.createdAt),
  ],
);

/** Last server state applied or acknowledged for a key; `field` is '' for a whole record. */
export const syncAcked = sqliteTable(
  'sync_acked',
  {
    accountId: text('account_id').notNull(),
    collection: text('collection').notNull(),
    recordKey: text('record_key').notNull(),
    field: text('field').notNull().default(''),
    hlc: text('hlc').notNull(),
    deviceId: text('device_id').notNull().default(''),
    serverSeq: integer('server_seq').notNull(),
    deleted: integer('deleted', { mode: 'boolean' }).notNull().default(false),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.collection, t.recordKey, t.field] })],
);

/** A pulled record held until its parent arrives or its local row can be created. */
export const syncPending = sqliteTable(
  'sync_pending',
  {
    accountId: text('account_id').notNull(),
    collection: text('collection').notNull(),
    recordKey: text('record_key').notNull(),
    hlc: text('hlc').notNull(),
    deviceId: text('device_id').notNull(),
    deleted: integer('deleted', { mode: 'boolean' }).notNull().default(false),
    payloadJson: text('payload_json', { mode: 'json' }).$type<unknown>(),
    serverSeq: integer('server_seq').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.collection, t.recordKey] })],
);

/** The HLC last applied for a per-field setting. */
export const syncSettingState = sqliteTable(
  'sync_setting_state',
  {
    accountId: text('account_id').notNull(),
    collection: text('collection').notNull(),
    recordKey: text('record_key').notNull(),
    field: text('field').notNull(),
    hlc: text('hlc').notNull(),
    deviceId: text('device_id').notNull().default(''),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.collection, t.recordKey, t.field] })],
);

/** Bounded, provider-scoped activity log for operations, failures and health checks. */
export const extensionLogs = sqliteTable(
  'extension_logs',
  {
    id: text('id').primaryKey(),
    providerId: text('provider_id').notNull(),
    level: text('level').notNull(),
    code: text('code').notNull(),
    message: text('message').notNull(),
    detailsJson: text('details_json', { mode: 'json' }).$type<Record<string, unknown> | null>(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    index('extension_logs_provider_created_idx').on(t.providerId, t.createdAt),
    index('extension_logs_level_created_idx').on(t.level, t.createdAt),
  ],
);

export const schema = {
  readerPreferences,
  themePreferences,
  themes,
  appSettings,
  providerSettings,
  mangaIdentities,
  mangaProviderMappings,
  mangaTitles,
  mangaPeople,
  mangaTags,
  mangaTagMemberships,
  categories,
  libraryViews,
  releaseEvents,
  libraryEntries,
  libraryCategoryMemberships,
  chapters,
  chapterPages,
  chapterReadState,
  readingHistory,
  extensionRegistries,
  installedExtensions,
  migrationJobs,
  migrationHistory,
  trackingLinks,
  searchHistory,
  savedSearches,
  cacheEntries,
  downloads,
  syncState,
  syncOutbox,
  syncAcked,
  syncPending,
  syncSettingState,
  extensionLogs,
};

export type AppSchema = typeof schema;
