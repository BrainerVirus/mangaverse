import { and, eq } from 'drizzle-orm';
import {
  categoryMembershipKey,
  checkPulledAppSettingField,
  checkPulledProviderSettingField,
  compareHlcOrder,
  keyParts,
  orderForApply,
  providerMappingKey,
  getDefaultAppSettings,
  toMangaId,
  type SyncCollection,
  type SyncPerFieldCollection,
} from '@app/shared';
import type { AppDrizzleDb } from '../adapter.js';
import { withTransaction } from '../transactions.js';
import {
  appSettings,
  categories,
  chapterReadState,
  chapters,
  libraryCategoryMemberships,
  libraryEntries,
  mangaIdentities,
  mangaProviderMappings,
  mangaTitles,
  providerSettings,
  readerPreferences,
  syncAcked,
  syncOutbox,
  syncPending,
  syncSettingState,
  themePreferences,
  themes,
  trackingLinks,
} from '../schema.js';
import { acceptChapterReadState } from '../repositories/progress-ordering.js';
import { mergeMangaIdentities } from '../repositories/identity-merge.js';
import { enqueueRecordDelete, enqueueRecordUpsert } from './local-state.js';
import type { SyncRecordRow, SyncSettingFieldRow } from '@app/shared';
import type { SyncSession } from './types.js';
import {
  identityPayload,
  libraryEntryPayload,
  mappingPayload,
  membershipPayload,
} from './payloads.js';

type Payload = Readonly<Record<string, unknown>>;

function str(payload: Payload, key: string): string | undefined {
  const value = payload[key];
  return typeof value === 'string' ? value : undefined;
}

function nullableStr(payload: Payload, key: string): string | null {
  const value = payload[key];
  return typeof value === 'string' ? value : null;
}

function bool(payload: Payload, key: string, fallback = false): boolean {
  const value = payload[key];
  return typeof value === 'boolean' ? value : fallback;
}

function num(payload: Payload, key: string, fallback = 0): number {
  const value = payload[key];
  return typeof value === 'number' ? value : fallback;
}

export interface ApplyOutcome {
  readonly applied: number;
  readonly held: number;
}

/** The last (hlc, device) this device applied or acknowledged for a whole record. */
function ackedOrder(
  db: AppDrizzleDb,
  accountId: string,
  collection: string,
  recordKey: string,
): { readonly hlc: string; readonly deviceId: string } | undefined {
  const row = db
    .select({ hlc: syncAcked.hlc, deviceId: syncAcked.deviceId })
    .from(syncAcked)
    .where(
      and(
        eq(syncAcked.accountId, accountId),
        eq(syncAcked.collection, collection),
        eq(syncAcked.recordKey, recordKey),
        eq(syncAcked.field, ''),
      ),
    )
    .get();
  return row === undefined ? undefined : { hlc: row.hlc, deviceId: row.deviceId };
}

/**
 * The (hlc, device) of a still-pending local edit for a key, if any. A local edit that
 * orders at or after the incoming row wins, so the pull must not overwrite it.
 */
function pendingOrder(
  db: AppDrizzleDb,
  accountId: string,
  collection: string,
  recordKey: string,
  field: string,
): { readonly hlc: string; readonly deviceId: string } | undefined {
  const row = db
    .select({ hlc: syncOutbox.hlc, deviceId: syncOutbox.deviceId })
    .from(syncOutbox)
    .where(
      and(
        eq(syncOutbox.accountId, accountId),
        eq(syncOutbox.collection, collection),
        eq(syncOutbox.recordKey, recordKey),
        eq(syncOutbox.field, field),
      ),
    )
    .get();
  return row === undefined ? undefined : { hlc: row.hlc, deviceId: row.deviceId };
}

/** True when the incoming (hlc, device) strictly wins against a known order. */
function isIncomingNewer(
  incomingHlc: string,
  incomingDevice: string,
  known: { readonly hlc: string; readonly deviceId: string } | undefined,
): boolean {
  if (known === undefined) return true;
  return compareHlcOrder(incomingHlc, incomingDevice, known.hlc, known.deviceId) > 0;
}

function markAcked(
  db: AppDrizzleDb,
  session: SyncSession,
  record: { collection: string; record_key: string },
  hlc: string,
  deviceId: string,
  serverSeq: number,
  deleted: boolean,
  now: number,
): void {
  const updatedAt = new Date(now).toISOString();
  db.insert(syncAcked)
    .values({
      accountId: session.accountId,
      collection: record.collection,
      recordKey: record.record_key,
      field: '',
      hlc,
      deviceId,
      serverSeq,
      deleted,
      updatedAt,
    })
    .onConflictDoUpdate({
      target: [syncAcked.accountId, syncAcked.collection, syncAcked.recordKey, syncAcked.field],
      set: { hlc, deviceId, serverSeq, deleted, updatedAt },
    })
    .run();
}

function hold(db: AppDrizzleDb, session: SyncSession, record: SyncRecordRow, now: number): void {
  db.insert(syncPending)
    .values({
      accountId: session.accountId,
      collection: record.collection,
      recordKey: record.record_key,
      hlc: record.hlc,
      deviceId: record.device_id,
      deleted: record.deleted,
      payloadJson: record.payload,
      serverSeq: record.server_seq,
      createdAt: new Date(now).toISOString(),
    })
    .onConflictDoUpdate({
      target: [syncPending.accountId, syncPending.collection, syncPending.recordKey],
      set: {
        hlc: record.hlc,
        deviceId: record.device_id,
        deleted: record.deleted,
        payloadJson: record.payload,
        serverSeq: record.server_seq,
      },
    })
    .run();
}

function release(
  db: AppDrizzleDb,
  session: SyncSession,
  collection: string,
  recordKey: string,
): void {
  db.delete(syncPending)
    .where(
      and(
        eq(syncPending.accountId, session.accountId),
        eq(syncPending.collection, collection),
        eq(syncPending.recordKey, recordKey),
      ),
    )
    .run();
}

function identityExists(db: AppDrizzleDb, id: string): boolean {
  return (
    db
      .select({ id: mangaIdentities.id })
      .from(mangaIdentities)
      .where(eq(mangaIdentities.id, id))
      .get() !== undefined
  );
}

function mappingForProvider(
  db: AppDrizzleDb,
  providerId: string,
  providerMangaId: string,
): typeof mangaProviderMappings.$inferSelect | undefined {
  return db
    .select()
    .from(mangaProviderMappings)
    .where(
      and(
        eq(mangaProviderMappings.providerId, providerId),
        eq(mangaProviderMappings.providerMangaId, providerMangaId),
      ),
    )
    .get();
}

// ---------------------------------------------------------------------------
// Identity merge propagation
// ---------------------------------------------------------------------------

/**
 * After two identities collapse, push the correction so other devices converge: the
 * winner identity and its mappings, the winner's library entry and memberships, and a
 * tombstone for the loser identity (and its library entry/memberships). The tombstone is
 * how a "redirect" travels to a device that still holds the loser.
 */
function propagateMerge(
  db: AppDrizzleDb,
  winnerId: string,
  loserId: string,
  loserMembershipKeys: readonly string[],
  now: number,
): void {
  const winner = db.select().from(mangaIdentities).where(eq(mangaIdentities.id, winnerId)).get();
  if (winner !== undefined) {
    enqueueRecordUpsert(db, 'manga_identities', winnerId, identityPayload(winner), now);
  }
  for (const mapping of db
    .select()
    .from(mangaProviderMappings)
    .where(eq(mangaProviderMappings.mangaId, winnerId))
    .all()) {
    enqueueRecordUpsert(
      db,
      'manga_provider_mappings',
      providerMappingKey(mapping.providerId, mapping.providerMangaId),
      mappingPayload(mapping),
      now,
    );
  }
  const winnerEntry = db
    .select()
    .from(libraryEntries)
    .where(eq(libraryEntries.mangaId, winnerId))
    .get();
  if (winnerEntry !== undefined) {
    enqueueRecordUpsert(db, 'library_entries', winnerId, libraryEntryPayload(winnerEntry), now);
    for (const membership of db
      .select()
      .from(libraryCategoryMemberships)
      .where(eq(libraryCategoryMemberships.libraryEntryId, winnerEntry.id))
      .all()) {
      enqueueRecordUpsert(
        db,
        'library_category_memberships',
        categoryMembershipKey(winnerId, membership.categoryId),
        membershipPayload(winnerId, membership.categoryId),
        now,
      );
    }
  }
  enqueueRecordDelete(db, 'manga_identities', loserId, now);
  enqueueRecordDelete(db, 'library_entries', loserId, now);
  for (const key of loserMembershipKeys) {
    enqueueRecordDelete(db, 'library_category_memberships', key, now);
  }
}

// Reads the loser's membership keys before the merge deletes/moves them, so their
// tombstones travel to devices that still hold the old identity.
function readLoserMembershipKeys(db: AppDrizzleDb, loserId: string): string[] {
  const entry = db
    .select({ id: libraryEntries.id })
    .from(libraryEntries)
    .where(eq(libraryEntries.mangaId, loserId))
    .get();
  if (entry === undefined) return [];
  return db
    .select({ categoryId: libraryCategoryMemberships.categoryId })
    .from(libraryCategoryMemberships)
    .where(eq(libraryCategoryMemberships.libraryEntryId, entry.id))
    .all()
    .map((row) => categoryMembershipKey(loserId, row.categoryId));
}

// ---------------------------------------------------------------------------
// Whole-record application
// ---------------------------------------------------------------------------

function upsertIdentity(db: AppDrizzleDb, payload: Payload): void {
  const id = str(payload, 'id');
  if (id === undefined) return;
  const values = {
    id,
    canonicalTitle: str(payload, 'canonicalTitle') ?? '',
    status: str(payload, 'status') ?? 'unknown',
    contentRating: str(payload, 'contentRating') ?? 'unknown',
    language: nullableStr(payload, 'language'),
    description: nullableStr(payload, 'description'),
    coverImageUrl: nullableStr(payload, 'coverImageUrl'),
    merged: bool(payload, 'merged'),
    mergedFromIdsJson: Array.isArray(payload.mergedFromIds)
      ? (payload.mergedFromIds as string[])
      : null,
    userOverridesJson:
      payload.userOverrides !== null && typeof payload.userOverrides === 'object'
        ? (payload.userOverrides as Record<string, unknown>)
        : null,
    defaultProviderMappingId: str(payload, 'defaultProviderMappingId') ?? '',
    preferredChapterSourceId: nullableStr(payload, 'preferredChapterSourceId'),
    createdAt: nullableStr(payload, 'createdAt'),
    updatedAt: nullableStr(payload, 'updatedAt'),
  };
  db.insert(mangaIdentities)
    .values(values)
    .onConflictDoUpdate({
      target: mangaIdentities.id,
      set: {
        canonicalTitle: values.canonicalTitle,
        status: values.status,
        contentRating: values.contentRating,
        language: values.language,
        description: values.description,
        coverImageUrl: values.coverImageUrl,
        merged: values.merged,
        mergedFromIdsJson: values.mergedFromIdsJson,
        userOverridesJson: values.userOverridesJson,
        defaultProviderMappingId: values.defaultProviderMappingId,
        preferredChapterSourceId: values.preferredChapterSourceId,
        updatedAt: values.updatedAt,
      },
    })
    .run();
}

function upsertMapping(db: AppDrizzleDb, payload: Payload): void {
  const mangaId = str(payload, 'mangaId');
  const providerId = str(payload, 'providerId');
  const providerMangaId = str(payload, 'providerMangaId');
  if (mangaId === undefined || providerId === undefined || providerMangaId === undefined) return;
  const existing = mappingForProvider(db, providerId, providerMangaId);
  const providerTitle = nullableStr(payload, 'providerTitle');
  const providerUrl = nullableStr(payload, 'providerUrl');
  if (existing !== undefined) {
    db.update(mangaProviderMappings)
      .set({ mangaId, providerTitle, providerUrl })
      .where(eq(mangaProviderMappings.id, existing.id))
      .run();
    return;
  }
  db.insert(mangaProviderMappings)
    .values({
      id: str(payload, 'id') ?? crypto.randomUUID(),
      mangaId,
      providerId,
      providerMangaId,
      providerTitle,
      providerUrl,
    })
    .run();
}

function upsertCategory(db: AppDrizzleDb, payload: Payload): void {
  const id = str(payload, 'id');
  if (id === undefined) return;
  const name = str(payload, 'name') ?? '';
  const color = nullableStr(payload, 'color');
  const pinned = bool(payload, 'pinned');
  const sortIndex = typeof payload.sortIndex === 'number' ? (payload.sortIndex as number) : null;
  const createdAt = nullableStr(payload, 'createdAt');
  const updatedAt = nullableStr(payload, 'updatedAt');
  db.insert(categories)
    .values({ id, name, color, pinned, sortIndex, createdAt, updatedAt })
    .onConflictDoUpdate({
      target: categories.id,
      set: { name, color, pinned, sortIndex, updatedAt },
    })
    .run();
}

function upsertLibraryEntry(db: AppDrizzleDb, payload: Payload): boolean {
  const mangaId = str(payload, 'mangaId');
  if (mangaId === undefined || !identityExists(db, mangaId)) return false;
  const existing = db
    .select({ id: libraryEntries.id })
    .from(libraryEntries)
    .where(eq(libraryEntries.mangaId, mangaId))
    .get();
  const values = {
    mangaId,
    favorite: bool(payload, 'favorite'),
    status: str(payload, 'status') ?? 'reading',
    unreadCount: num(payload, 'unreadCount'),
    lastReadChapterId: nullableStr(payload, 'lastReadChapterId'),
    activeProviderMappingId: nullableStr(payload, 'activeProviderMappingId'),
    progressPercent:
      typeof payload.progressPercent === 'number' ? (payload.progressPercent as number) : null,
    notes: nullableStr(payload, 'notes'),
    addedAt: nullableStr(payload, 'addedAt'),
    updatedAt: nullableStr(payload, 'updatedAt'),
  };
  if (existing !== undefined) {
    db.update(libraryEntries)
      .set({
        favorite: values.favorite,
        status: values.status,
        unreadCount: values.unreadCount,
        lastReadChapterId: values.lastReadChapterId,
        activeProviderMappingId: values.activeProviderMappingId,
        progressPercent: values.progressPercent,
        notes: values.notes,
        updatedAt: values.updatedAt,
      })
      .where(eq(libraryEntries.id, existing.id))
      .run();
  } else {
    db.insert(libraryEntries)
      .values({ id: crypto.randomUUID(), ...values })
      .run();
  }
  return true;
}

function applyMembership(db: AppDrizzleDb, payload: Payload): boolean {
  const mangaId = str(payload, 'mangaId');
  const categoryId = str(payload, 'categoryId');
  if (mangaId === undefined || categoryId === undefined || !identityExists(db, mangaId))
    return false;
  const entry = db
    .select({ id: libraryEntries.id })
    .from(libraryEntries)
    .where(eq(libraryEntries.mangaId, mangaId))
    .get();
  if (entry === undefined) return false;
  db.insert(libraryCategoryMemberships)
    .values({ libraryEntryId: entry.id, categoryId })
    .onConflictDoNothing()
    .run();
  return true;
}

function applyChapterReadState(db: AppDrizzleDb, payload: Payload): boolean {
  const providerId = str(payload, 'providerId');
  const providerMangaId = str(payload, 'providerMangaId');
  const providerChapterId = str(payload, 'providerChapterId');
  if (
    providerId === undefined ||
    providerMangaId === undefined ||
    providerChapterId === undefined
  ) {
    return false;
  }
  const mapping = mappingForProvider(db, providerId, providerMangaId);
  if (mapping === undefined) return false;
  const chapter = db
    .select()
    .from(chapters)
    .where(
      and(
        eq(chapters.providerMappingId, mapping.id),
        eq(chapters.providerChapterId, providerChapterId),
      ),
    )
    .get();
  if (chapter === undefined) return false;

  const updatedAt = nullableStr(payload, 'updatedAt') ?? new Date().toISOString();
  const incoming = {
    timestamp: updatedAt,
    pageIndex: num(payload, 'lastPageIndex'),
    readPercent: num(payload, 'readPercent'),
    completed: bool(payload, 'completed'),
  };
  const existing = db
    .select()
    .from(chapterReadState)
    .where(eq(chapterReadState.chapterId, chapter.id))
    .get();
  if (!acceptChapterReadState(existing, incoming)) return true;
  db.insert(chapterReadState)
    .values({
      chapterId: chapter.id,
      mangaId: mapping.mangaId,
      providerMappingId: mapping.id,
      readPercent: incoming.readPercent,
      lastPageIndex: incoming.pageIndex,
      completed: incoming.completed,
      startedAt: nullableStr(payload, 'startedAt'),
      updatedAt,
    })
    .onConflictDoUpdate({
      target: chapterReadState.chapterId,
      set: {
        readPercent: incoming.readPercent,
        lastPageIndex: incoming.pageIndex,
        completed: incoming.completed,
        startedAt: nullableStr(payload, 'startedAt'),
        updatedAt,
      },
    })
    .run();
  return true;
}

function upsertReaderPreference(db: AppDrizzleDb, payload: Payload): void {
  const id = str(payload, 'id');
  if (id === undefined) return;
  const settings =
    payload.settings !== null && typeof payload.settings === 'object'
      ? (payload.settings as Record<string, unknown>)
      : {};
  const updatedAt = nullableStr(payload, 'updatedAt');
  db.insert(readerPreferences)
    .values({ id, settingsJson: settings, updatedAt })
    .onConflictDoUpdate({
      target: readerPreferences.id,
      set: { settingsJson: settings, updatedAt },
    })
    .run();
}

function upsertThemePreference(db: AppDrizzleDb, payload: Payload): void {
  const id = str(payload, 'id');
  if (id === undefined) return;
  // A pulled row without a preset carries no choice, so it takes the default theme.
  const presetId = str(payload, 'presetId') ?? 'hanko-pop';
  const dark = bool(payload, 'dark');
  const updatedAt = nullableStr(payload, 'updatedAt');
  db.insert(themePreferences)
    .values({ id, presetId, dark, updatedAt })
    .onConflictDoUpdate({ target: themePreferences.id, set: { presetId, dark, updatedAt } })
    .run();
}

function upsertTheme(db: AppDrizzleDb, payload: Payload): void {
  const id = str(payload, 'id');
  if (id === undefined) return;
  const name = str(payload, 'name') ?? '';
  const definition =
    payload.definition !== null && typeof payload.definition === 'object'
      ? (payload.definition as Record<string, unknown>)
      : {};
  const createdAt = nullableStr(payload, 'createdAt') ?? new Date().toISOString();
  const updatedAt = nullableStr(payload, 'updatedAt') ?? createdAt;
  db.insert(themes)
    .values({
      id,
      name,
      definitionJson: definition as never,
      createdAt,
      updatedAt,
    })
    .onConflictDoUpdate({
      target: themes.id,
      set: { name, definitionJson: definition as never, updatedAt },
    })
    .run();
}

function upsertMangaTitle(db: AppDrizzleDb, payload: Payload): boolean {
  const mangaId = str(payload, 'mangaId');
  if (mangaId === undefined || !identityExists(db, mangaId)) return false;
  const locale = nullableStr(payload, 'locale');
  const value = str(payload, 'value');
  if (value === undefined) return true;
  const existing = db
    .select({ id: mangaTitles.id })
    .from(mangaTitles)
    .where(
      and(
        eq(mangaTitles.mangaId, mangaId),
        eq(mangaTitles.value, value),
        locale === null ? eq(mangaTitles.locale, '') : eq(mangaTitles.locale, locale),
      ),
    )
    .get();
  if (existing === undefined) {
    db.insert(mangaTitles).values({ id: crypto.randomUUID(), mangaId, locale, value }).run();
  }
  return true;
}

function upsertTrackingLink(db: AppDrizzleDb, payload: Payload): boolean {
  const mangaId = str(payload, 'mangaId');
  const service = str(payload, 'service');
  const externalId = str(payload, 'externalId');
  if (mangaId === undefined || service === undefined || externalId === undefined) return true;
  if (!identityExists(db, mangaId)) return false;
  const externalUrl = nullableStr(payload, 'externalUrl');
  db.insert(trackingLinks)
    .values({ id: crypto.randomUUID(), mangaId, service, externalId, externalUrl })
    .onConflictDoNothing()
    .run();
  return true;
}

function deleteRecord(
  db: AppDrizzleDb,
  collection: SyncCollection,
  recordKey: string,
  payload: Payload | null,
): void {
  switch (collection) {
    case 'manga_identities':
      db.delete(mangaIdentities).where(eq(mangaIdentities.id, recordKey)).run();
      break;
    case 'manga_provider_mappings': {
      const [providerId, providerMangaId] = keyParts(recordKey);
      if (providerId !== undefined && providerMangaId !== undefined) {
        db.delete(mangaProviderMappings)
          .where(
            and(
              eq(mangaProviderMappings.providerId, providerId),
              eq(mangaProviderMappings.providerMangaId, providerMangaId),
            ),
          )
          .run();
      }
      break;
    }
    case 'categories':
      db.delete(categories).where(eq(categories.id, recordKey)).run();
      break;
    case 'library_entries':
      db.delete(libraryEntries).where(eq(libraryEntries.mangaId, recordKey)).run();
      break;
    case 'library_category_memberships': {
      const [mangaId, categoryId] = keyParts(recordKey);
      if (mangaId !== undefined && categoryId !== undefined) {
        const entry = db
          .select({ id: libraryEntries.id })
          .from(libraryEntries)
          .where(eq(libraryEntries.mangaId, mangaId))
          .get();
        if (entry !== undefined) {
          db.delete(libraryCategoryMemberships)
            .where(
              and(
                eq(libraryCategoryMemberships.libraryEntryId, entry.id),
                eq(libraryCategoryMemberships.categoryId, categoryId),
              ),
            )
            .run();
        }
      }
      break;
    }
    case 'chapter_read_state': {
      const providerChapterId = payload === null ? undefined : str(payload, 'providerChapterId');
      if (providerChapterId !== undefined) {
        const chapter = db
          .select({ id: chapters.id })
          .from(chapters)
          .where(eq(chapters.providerChapterId, providerChapterId))
          .get();
        if (chapter !== undefined) {
          db.delete(chapterReadState).where(eq(chapterReadState.chapterId, chapter.id)).run();
        }
      }
      break;
    }
    case 'reader_preferences':
      db.delete(readerPreferences).where(eq(readerPreferences.id, recordKey)).run();
      break;
    case 'theme_preferences':
      db.delete(themePreferences).where(eq(themePreferences.id, recordKey)).run();
      break;
    case 'themes':
      db.delete(themes).where(eq(themes.id, recordKey)).run();
      break;
    default:
      break;
  }
}

/**
 * Collections with a real local apply. A collection without one is held in `sync_pending`
 * and never acknowledged, so a pull cannot silently drop a row it does not understand.
 */
const APPLY_IMPLEMENTED: ReadonlySet<SyncCollection> = new Set<SyncCollection>([
  'manga_identities',
  'manga_provider_mappings',
  'manga_titles',
  'categories',
  'library_entries',
  'library_category_memberships',
  'chapter_read_state',
  'reader_preferences',
  'theme_preferences',
  'themes',
  'tracking_links',
]);

/**
 * Applies one pulled row. Returns `true` when it was applied and `false` when it was held
 * for a missing parent or for a collection this client cannot apply. Never enqueues the
 * row: applying is a direct local write (`propagateMerge` is the only sanctioned enqueue).
 */
export async function applyPulledRecord(
  db: AppDrizzleDb,
  session: SyncSession,
  record: SyncRecordRow,
  now: number,
): Promise<boolean> {
  const { accountId } = session;
  // A collection with no local apply is held, never acknowledged and dropped.
  if (!APPLY_IMPLEMENTED.has(record.collection)) {
    hold(db, session, record, now);
    return false;
  }
  // A local edit at an equal-or-greater (hlc, device) wins; the pull is not authoritative.
  if (
    !isIncomingNewer(
      record.hlc,
      record.device_id,
      pendingOrder(db, accountId, record.collection, record.record_key, ''),
    )
  ) {
    return true;
  }
  if (
    !isIncomingNewer(
      record.hlc,
      record.device_id,
      ackedOrder(db, accountId, record.collection, record.record_key),
    )
  ) {
    return true;
  }

  const payload = (record.payload ?? null) as Payload | null;

  if (record.deleted) {
    deleteRecord(db, record.collection, record.record_key, payload);
    markAcked(db, session, record, record.hlc, record.device_id, record.server_seq, true, now);
    return true;
  }

  if (payload === null) {
    markAcked(db, session, record, record.hlc, record.device_id, record.server_seq, false, now);
    return true;
  }

  const collection = record.collection;

  // A mapping whose provider key already points at another identity merges the two.
  if (collection === 'manga_provider_mappings') {
    return applyPulledMapping(db, session, record, payload, now);
  }

  let applied = true;
  withTransaction(db, (tx) => {
    switch (collection) {
      case 'manga_identities':
        upsertIdentity(tx, payload);
        break;
      case 'categories':
        upsertCategory(tx, payload);
        break;
      case 'themes':
        upsertTheme(tx, payload);
        break;
      case 'library_entries':
        applied = upsertLibraryEntry(tx, payload);
        break;
      case 'library_category_memberships':
        applied = applyMembership(tx, payload);
        break;
      case 'chapter_read_state':
        applied = applyChapterReadState(tx, payload);
        break;
      case 'reader_preferences':
        upsertReaderPreference(tx, payload);
        break;
      case 'theme_preferences':
        upsertThemePreference(tx, payload);
        break;
      case 'manga_titles':
        applied = upsertMangaTitle(tx, payload);
        break;
      case 'tracking_links':
        applied = upsertTrackingLink(tx, payload);
        break;
      default:
        break;
    }
    if (applied) {
      markAcked(tx, session, record, record.hlc, record.device_id, record.server_seq, false, now);
    }
  });

  if (applied) {
    release(db, session, collection, record.record_key);
  } else {
    hold(db, session, record, now);
  }
  return applied;
}

async function applyPulledMapping(
  db: AppDrizzleDb,
  session: SyncSession,
  record: SyncRecordRow,
  payload: Payload,
  now: number,
): Promise<boolean> {
  const incomingIdentity = str(payload, 'mangaId');
  if (incomingIdentity === undefined || !identityExists(db, incomingIdentity)) {
    hold(db, session, record, now);
    return false;
  }
  const providerId = str(payload, 'providerId');
  const providerMangaId = str(payload, 'providerMangaId');
  if (providerId === undefined || providerMangaId === undefined) {
    markAcked(db, session, record, record.hlc, record.device_id, record.server_seq, false, now);
    return true;
  }
  let resolvedIdentity = incomingIdentity;
  const local = mappingForProvider(db, providerId, providerMangaId);
  if (local !== undefined && local.mangaId !== incomingIdentity) {
    // Same mapping key, two identities: the lowest UUID wins.
    const winner = local.mangaId <= incomingIdentity ? local.mangaId : incomingIdentity;
    const loser = winner === local.mangaId ? incomingIdentity : local.mangaId;
    if (identityExists(db, loser)) {
      // The merge primitive moves the source's mappings; the loser may have none here
      // because the one mapping already points at the winner. Point it at the loser
      // first so the merge can absorb it back into the winner with its dependents.
      const loserHasMapping = db
        .select({ id: mangaProviderMappings.id })
        .from(mangaProviderMappings)
        .where(eq(mangaProviderMappings.mangaId, loser))
        .get();
      let reassigned = false;
      if (loserHasMapping === undefined) {
        db.update(mangaProviderMappings)
          .set({ mangaId: loser })
          .where(eq(mangaProviderMappings.id, local.id))
          .run();
        reassigned = true;
      }
      const loserMemberships = readLoserMembershipKeys(db, loser);
      // oxlint-disable-next-line react-doctor/async-await-in-loop -- merge is transactional on one database
      const merged = await mergeMangaIdentities(db, {
        targetId: toMangaId(winner),
        sourceId: toMangaId(loser),
      });
      if (merged.ok) {
        propagateMerge(db, winner, loser, loserMemberships, now);
        resolvedIdentity = winner;
      } else if (reassigned) {
        // Put the mapping back on the winner so local reads are not left pointing at a
        // dangling identity; the next sync retries the merge.
        db.update(mangaProviderMappings)
          .set({ mangaId: winner })
          .where(eq(mangaProviderMappings.id, local.id))
          .run();
      }
    }
  }

  // Point the mapping at the surviving identity; the incoming one may have just been
  // absorbed as the loser, so an FK to the raw payload id would dangle.
  // `propagateMerge` above is the only sanctioned enqueue during apply (it corrects a
  // merge for other devices); the mapping row itself is written, never re-enqueued.
  const targetPayload = { ...payload, mangaId: resolvedIdentity };
  withTransaction(db, (tx) => {
    upsertMapping(tx, targetPayload);
    markAcked(tx, session, record, record.hlc, record.device_id, record.server_seq, false, now);
  });
  release(db, session, 'manga_provider_mappings', record.record_key);
  return true;
}

// ---------------------------------------------------------------------------
// Per-field settings
// ---------------------------------------------------------------------------

function shouldApplyField(
  db: AppDrizzleDb,
  session: SyncSession,
  collection: SyncPerFieldCollection,
  recordKey: string,
  field: string,
  incomingHlc: string,
  incomingDevice: string,
): boolean {
  if (
    !isIncomingNewer(
      incomingHlc,
      incomingDevice,
      pendingOrder(db, session.accountId, collection, recordKey, field),
    )
  ) {
    return false;
  }
  const applied = db
    .select({ hlc: syncSettingState.hlc, deviceId: syncSettingState.deviceId })
    .from(syncSettingState)
    .where(
      and(
        eq(syncSettingState.accountId, session.accountId),
        eq(syncSettingState.collection, collection),
        eq(syncSettingState.recordKey, recordKey),
        eq(syncSettingState.field, field),
      ),
    )
    .get();
  return isIncomingNewer(
    incomingHlc,
    incomingDevice,
    applied === undefined ? undefined : { hlc: applied.hlc, deviceId: applied.deviceId },
  );
}

function markFieldApplied(
  db: AppDrizzleDb,
  session: SyncSession,
  collection: SyncPerFieldCollection,
  recordKey: string,
  field: string,
  hlc: string,
  deviceId: string,
  now: number,
): void {
  const updatedAt = new Date(now).toISOString();
  db.insert(syncSettingState)
    .values({
      accountId: session.accountId,
      collection,
      recordKey,
      field,
      hlc,
      deviceId,
      updatedAt,
    })
    .onConflictDoUpdate({
      target: [
        syncSettingState.accountId,
        syncSettingState.collection,
        syncSettingState.recordKey,
        syncSettingState.field,
      ],
      set: { hlc, deviceId, updatedAt },
    })
    .run();
}

export function applyPulledSettingField(
  db: AppDrizzleDb,
  session: SyncSession,
  row: SyncSettingFieldRow,
  now: number,
): void {
  if (
    !shouldApplyField(
      db,
      session,
      row.collection,
      row.record_key,
      row.field,
      row.hlc,
      row.device_id,
    )
  ) {
    return;
  }
  const check =
    row.collection === 'app_settings'
      ? checkPulledAppSettingField(row.field, row.value)
      : checkPulledProviderSettingField(row.record_key, row.field, row.value);
  if (!check.ok) {
    // A rejected value (unshared key, retired legacy key or a shape this build cannot
    // read) is recorded as seen and not merged: the blob is written whole, so one bad
    // field would make every unrelated setting fall back to defaults on the next read.
    markFieldApplied(
      db,
      session,
      row.collection,
      row.record_key,
      row.field,
      row.hlc,
      row.device_id,
      now,
    );
    return;
  }
  const value = check.value;

  withTransaction(db, (tx) => {
    if (row.collection === 'app_settings') {
      const existing = tx
        .select()
        .from(appSettings)
        .where(eq(appSettings.key, record_key_or_global(row)))
        .get();
      // Start from the defaults so a partial per-field update is still a valid blob:
      // device-only keys (cache budget, DNS) are never synced, so they stay default.
      const base =
        existing?.valueJson !== null && typeof existing?.valueJson === 'object'
          ? (existing.valueJson as Record<string, unknown>)
          : { ...getDefaultAppSettings() };
      const next = { ...base, [row.field]: value };
      const updatedAt = new Date(now).toISOString();
      tx.insert(appSettings)
        .values({ key: record_key_or_global(row), valueJson: next, updatedAt })
        .onConflictDoUpdate({
          target: appSettings.key,
          set: { valueJson: next, updatedAt },
        })
        .run();
    } else {
      const existing = tx
        .select()
        .from(providerSettings)
        .where(eq(providerSettings.providerId, row.record_key))
        .get();
      const next = { ...(existing?.settingsJson ?? {}), [row.field]: value };
      const updatedAt = new Date(now).toISOString();
      tx.insert(providerSettings)
        .values({
          providerId: row.record_key,
          label: existing?.label ?? null,
          settingsJson: next,
          updatedAt,
        })
        .onConflictDoUpdate({
          target: providerSettings.providerId,
          set: { settingsJson: next, updatedAt },
        })
        .run();
    }
    markFieldApplied(
      tx,
      session,
      row.collection,
      row.record_key,
      row.field,
      row.hlc,
      row.device_id,
      now,
    );
  });
}

function record_key_or_global(row: SyncSettingFieldRow): string {
  return row.record_key === '' ? 'global' : row.record_key;
}

// ---------------------------------------------------------------------------
// Batch application
// ---------------------------------------------------------------------------

/** Retries every held row; returns how many still cannot apply. */
export function drainPending(db: AppDrizzleDb, session: SyncSession, now: number): Promise<number> {
  const held = db
    .select()
    .from(syncPending)
    .where(eq(syncPending.accountId, session.accountId))
    .all();
  let stillHeld = 0;
  return (async () => {
    for (const row of held) {
      const record: SyncRecordRow = {
        collection: row.collection as SyncCollection,
        record_key: row.recordKey,
        hlc: row.hlc,
        device_id: row.deviceId,
        deleted: row.deleted,
        deleted_at: null,
        payload: row.payloadJson as Readonly<Record<string, unknown>> | null,
        updated_at: row.createdAt,
        server_seq: row.serverSeq,
      };
      // oxlint-disable-next-line react-doctor/async-await-in-loop -- held rows apply in order so a parent can unblock the next
      const applied = await applyPulledRecord(db, session, record, now);
      if (!applied) stillHeld += 1;
    }
    return stillHeld;
  })();
}

/**
 * Applies one pull page: records in dependency order, then settings fields. A dependent
 * whose parent is absent is held (never dropped); the next sync retries it.
 */
export async function applyPull(
  db: AppDrizzleDb,
  session: SyncSession,
  pull: {
    readonly records: readonly SyncRecordRow[];
    readonly setting_fields: readonly SyncSettingFieldRow[];
  },
  now: number,
): Promise<ApplyOutcome> {
  let applied = 0;
  let held = 0;
  const ordered = orderForApply(
    pull.records.map((record) => ({
      ...record,
      payload: record.payload ?? null,
    })),
  );
  // Track keys provided earlier in this batch so a dependent applies after its parent.
  for (const record of ordered) {
    // oxlint-disable-next-line react-doctor/async-await-in-loop -- rows depend on earlier rows in the batch
    const ok = await applyPulledRecord(db, session, record, now);
    if (ok) applied += 1;
    else held += 1;
  }
  for (const field of pull.setting_fields) {
    applyPulledSettingField(db, session, field, now);
    applied += 1;
  }
  return { applied, held };
}
