import { eq } from 'drizzle-orm';
import {
  APP_SETTINGS_STORAGE_KEY,
  appSettingSyncPolicy,
  categoryMembershipKey,
  chapterReadStateKey,
  checkPulledAppSettingField,
  checkPulledProviderSettingField,
  identityKey,
  legacyContentSelection,
  libraryEntryKey,
  preferenceKey,
  providerMappingKey,
  providerSettingSyncPolicy,
  storedProviderContentSelection,
} from '@app/shared';
import type { AppDrizzleDb } from '../adapter.js';
import {
  appSettings,
  categories,
  chapterReadState,
  chapters,
  libraryCategoryMemberships,
  libraryEntries,
  mangaIdentities,
  mangaProviderMappings,
  providerSettings,
  readerPreferences,
  themePreferences,
  themes,
} from '../schema.js';
import { withTransaction } from '../transactions.js';
import type { SyncSession } from './types.js';
import {
  enqueueAppSettingField,
  enqueueProviderSettingField,
  enqueueRecordUpsert,
} from './local-state.js';
import {
  categoryPayload,
  chapterReadStatePayload,
  identityPayload,
  libraryEntryPayload,
  mappingPayload,
  membershipPayload,
  readerPreferencePayload,
  themePayload,
  themePreferencePayload,
} from './payloads.js';

/**
 * What a first sign-in would send from this device (#227). The engine only pushes its
 * outbox, so a local-only library has to be seeded once the user chooses Upload. Both the
 * preview and the seed read the same rows: the count a user sees is the number of rows
 * the seed enqueues.
 */
export interface SyncLocalCounts {
  readonly identities: number;
  readonly mappings: number;
  readonly libraryEntries: number;
  readonly categories: number;
  readonly memberships: number;
  readonly chapterReadStates: number;
  readonly readerPreferences: number;
  readonly themePreferences: number;
  readonly themes: number;
  readonly appSettings: number;
  readonly providerSettings: number;
}

export function totalLocalCounts(counts: SyncLocalCounts): number {
  return (
    counts.identities +
    counts.mappings +
    counts.libraryEntries +
    counts.categories +
    counts.memberships +
    counts.chapterReadStates +
    counts.readerPreferences +
    counts.themePreferences +
    counts.themes +
    counts.appSettings +
    counts.providerSettings
  );
}

/**
 * Every shareable app setting field, from either shape a row can take: the whole
 * `global` blob (what the settings page writes) or a single-key row. A blob is
 * expanded into its fields so the first upload sends the same fields a live edit
 * would enqueue, and a device-only key inside the blob still stays home.
 */
function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function shareableAppSettingRows(db: AppDrizzleDb): { key: string; value: unknown }[] {
  const out: { key: string; value: unknown }[] = [];
  for (const row of db
    .select({ key: appSettings.key, value: appSettings.valueJson })
    .from(appSettings)
    .all()) {
    if (row.key === APP_SETTINGS_STORAGE_KEY) {
      if (!isPlainRecord(row.value)) continue;
      const fields: Record<string, unknown> = { ...row.value };
      // A pre-S8 global blob carried only the legacy array. Adapt it to the atomic
      // selection so the first upload carries the current choice instead of waiting
      // for the next save to rewrite the row.
      if (
        !Object.hasOwn(fields, 'contentLanguages') &&
        Object.hasOwn(fields, 'preferredLanguages')
      ) {
        const legacy = legacyContentSelection(fields['preferredLanguages']);
        if (legacy !== undefined) fields['contentLanguages'] = legacy;
      }
      for (const [key, value] of Object.entries(fields)) {
        if (appSettingSyncPolicy(key) !== 'share') continue;
        const checked = checkPulledAppSettingField(key, value);
        if (checked.ok && checked.value !== null) out.push({ key, value: checked.value });
      }
      continue;
    }
    if (appSettingSyncPolicy(row.key) !== 'share') continue;
    const checked = checkPulledAppSettingField(row.key, row.value);
    if (checked.ok && checked.value !== null) out.push({ key: row.key, value: checked.value });
  }
  return out;
}

/**
 * Every shareable provider setting field, expanded from each provider's whole
 * settings record the same way a live edit would enqueue it. Only host-owned keys
 * chosen by `providerSettingSyncPolicy` leave; a manifest cannot widen this.
 * The atomic `contentSelection` is read through the shared legacy adapter, so an
 * upgraded profile whose row still holds only `preferredLanguages` seeds its
 * current selection as `contentSelection` on the first upload.
 */
function shareableProviderSettingRows(
  db: AppDrizzleDb,
): { providerId: string; key: string; value: unknown }[] {
  const out: { providerId: string; key: string; value: unknown }[] = [];
  for (const row of db.select().from(providerSettings).all()) {
    const settings = row.settingsJson;
    if (!isPlainRecord(settings)) continue;
    const selection = storedProviderContentSelection(settings);
    if (selection !== undefined) {
      const checked = checkPulledProviderSettingField(
        row.providerId,
        'contentSelection',
        selection,
      );
      if (checked.ok && checked.value !== null) {
        out.push({ providerId: row.providerId, key: 'contentSelection', value: checked.value });
      }
    }
    for (const [key, value] of Object.entries(settings)) {
      if (key === 'contentSelection') continue;
      if (providerSettingSyncPolicy(row.providerId, key) !== 'share') continue;
      if (value === null) continue;
      const checked = checkPulledProviderSettingField(row.providerId, key, value);
      if (checked.ok && checked.value !== null) {
        out.push({ providerId: row.providerId, key, value: checked.value });
      }
    }
  }
  return out;
}

/** Read-only counts of the rows that Upload would enqueue, for the preview. */
export function summarizeLocalSyncData(db: AppDrizzleDb): SyncLocalCounts {
  return {
    identities: db.select({ id: mangaIdentities.id }).from(mangaIdentities).all().length,
    mappings: db.select({ id: mangaProviderMappings.id }).from(mangaProviderMappings).all().length,
    libraryEntries: db.select({ id: libraryEntries.id }).from(libraryEntries).all().length,
    categories: db.select({ id: categories.id }).from(categories).all().length,
    memberships: db
      .select({ categoryId: libraryCategoryMemberships.categoryId })
      .from(libraryCategoryMemberships)
      .all().length,
    chapterReadStates: db
      .select({ chapterId: chapterReadState.chapterId })
      .from(chapterReadState)
      .all().length,
    readerPreferences: db.select({ id: readerPreferences.id }).from(readerPreferences).all().length,
    themePreferences: db.select({ id: themePreferences.id }).from(themePreferences).all().length,
    themes: db.select({ id: themes.id }).from(themes).all().length,
    appSettings: shareableAppSettingRows(db).length,
    providerSettings: shareableProviderSettingRows(db).length,
  };
}

/**
 * Enqueues the portable projection of every syncable local row for `session`, in
 * dependency order. Idempotent: the outbox upserts on (account, collection, record, field).
 * The active sync session must already belong to this account.
 */
export function enqueueLocalSnapshot(
  db: AppDrizzleDb,
  session: SyncSession,
  now = Date.now(),
): SyncLocalCounts {
  if (session.accountId.length === 0) {
    return {
      identities: 0,
      mappings: 0,
      libraryEntries: 0,
      categories: 0,
      memberships: 0,
      chapterReadStates: 0,
      readerPreferences: 0,
      themePreferences: 0,
      themes: 0,
      appSettings: 0,
      providerSettings: 0,
    };
  }

  // One transaction keeps a half-seeded outbox from reaching the server.
  withTransaction(db, (tx) => {
    for (const row of tx.select().from(mangaIdentities).all()) {
      enqueueRecordUpsert(tx, 'manga_identities', identityKey(row.id), identityPayload(row), now);
    }
    for (const row of tx.select().from(mangaProviderMappings).all()) {
      enqueueRecordUpsert(
        tx,
        'manga_provider_mappings',
        providerMappingKey(row.providerId, row.providerMangaId),
        mappingPayload(row),
        now,
      );
    }
    for (const row of tx.select().from(libraryEntries).all()) {
      enqueueRecordUpsert(
        tx,
        'library_entries',
        libraryEntryKey(row.mangaId),
        libraryEntryPayload(row),
        now,
      );
    }
    for (const row of tx.select().from(categories).all()) {
      enqueueRecordUpsert(tx, 'categories', identityKey(row.id), categoryPayload(row), now);
    }
    for (const row of tx
      .select({
        categoryId: libraryCategoryMemberships.categoryId,
        mangaId: libraryEntries.mangaId,
      })
      .from(libraryCategoryMemberships)
      .innerJoin(libraryEntries, eq(libraryCategoryMemberships.libraryEntryId, libraryEntries.id))
      .all()) {
      enqueueRecordUpsert(
        tx,
        'library_category_memberships',
        categoryMembershipKey(row.mangaId, row.categoryId),
        membershipPayload(row.mangaId, row.categoryId),
        now,
      );
    }
    for (const row of tx
      .select({
        readState: chapterReadState,
        providerChapterId: chapters.providerChapterId,
        releaseId: chapters.releaseId,
        providerId: chapters.providerId,
        mappingProviderId: mangaProviderMappings.providerId,
        providerMangaId: mangaProviderMappings.providerMangaId,
      })
      .from(chapterReadState)
      .innerJoin(chapters, eq(chapterReadState.chapterId, chapters.id))
      .innerJoin(mangaProviderMappings, eq(chapters.providerMappingId, mangaProviderMappings.id))
      .all()) {
      const payload = chapterReadStatePayload(
        row.readState,
        {
          providerChapterId: row.providerChapterId,
          releaseId: row.releaseId,
          providerId: row.providerId,
        },
        { providerId: row.mappingProviderId, providerMangaId: row.providerMangaId },
      );
      if (payload === undefined) continue;
      const stableId =
        row.releaseId !== null && row.releaseId !== undefined && row.releaseId !== ''
          ? row.releaseId
          : row.providerChapterId;
      if (stableId === null || stableId === undefined || stableId === '') continue;
      enqueueRecordUpsert(
        tx,
        'chapter_read_state',
        chapterReadStateKey(row.mappingProviderId, row.providerMangaId, stableId),
        payload,
        now,
      );
    }
    for (const row of tx.select().from(readerPreferences).all()) {
      enqueueRecordUpsert(
        tx,
        'reader_preferences',
        preferenceKey(row.id),
        readerPreferencePayload(row),
        now,
      );
    }
    for (const row of tx.select().from(themePreferences).all()) {
      enqueueRecordUpsert(
        tx,
        'theme_preferences',
        preferenceKey(row.id),
        themePreferencePayload(row),
        now,
      );
    }
    for (const row of tx.select().from(themes).all()) {
      enqueueRecordUpsert(tx, 'themes', identityKey(row.id), themePayload(row), now);
    }
    for (const row of shareableAppSettingRows(tx)) {
      enqueueAppSettingField(tx, row.key, row.value, now);
    }
    for (const row of shareableProviderSettingRows(tx)) {
      enqueueProviderSettingField(tx, row.providerId, row.key, row.value, now);
    }
  });

  return summarizeLocalSyncData(db);
}
