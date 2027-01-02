import { and, eq, inArray } from 'drizzle-orm';
import type { AppResult } from '@app/shared';
import {
  createAppError,
  err,
  normalizeDeclaredLanguages,
  ok,
  parseContentSelection,
  parseMangaDemographic,
  providerMappingKey,
  toMangaId,
  toProviderId,
  toProviderMappingId,
  toProviderMangaId,
  type ContentSelection,
  type MangaIdentity,
  type MangaPerson,
  type MangaProviderMapping,
  type MangaTag,
  type MangaTitle,
  type MangaId,
  type ProviderMappingId,
  type TrackingLink,
  type UserTitleOverride,
} from '@app/shared';
import type { AppDrizzleDb } from '../adapter.js';
import { readIdChunks } from '../read-id-chunks.js';
import { withTransaction } from '../transactions.js';
import { enqueueRecordUpsert } from '../sync/local-state.js';
import { identityPayload, mappingPayload } from '../sync/payloads.js';
import { getLibraryEntryForManga } from './library.js';
import { recomputeLibraryUnreadCounts } from './library-activity.js';
import {
  mangaIdentities,
  mangaPeople,
  mangaProviderMappings,
  mangaTagMemberships,
  mangaTags,
  mangaTitles,
  trackingLinks,
} from '../schema.js';

function newId(): string {
  return crypto.randomUUID();
}

/** Queues the identity's current row for sync; a no-op when no account is signed in. */
function enqueueIdentity(db: AppDrizzleDb, mangaId: MangaId): void {
  const row = db.select().from(mangaIdentities).where(eq(mangaIdentities.id, mangaId)).get();
  if (row !== undefined) {
    enqueueRecordUpsert(db, 'manga_identities', mangaId, identityPayload(row));
  }
}

interface IdentityRelations {
  readonly mappings: readonly (typeof mangaProviderMappings.$inferSelect)[];
  readonly titles: readonly (typeof mangaTitles.$inferSelect)[];
  readonly people: readonly (typeof mangaPeople.$inferSelect)[];
  readonly tags: readonly MangaTag[];
  readonly tracking: readonly (typeof trackingLinks.$inferSelect)[];
}

function buildMangaIdentity(
  row: typeof mangaIdentities.$inferSelect,
  relations: IdentityRelations,
): MangaIdentity {
  const alternativeTitles: MangaTitle[] = relations.titles.map((t) => ({
    value: t.value,
    ...(t.locale !== null && t.locale !== undefined && t.locale !== '' ? { locale: t.locale } : {}),
  }));

  const authors: MangaPerson[] = relations.people
    .filter((p) => p.kind === 'author')
    .map((p) => ({
      name: p.name,
      ...(p.role !== null && p.role !== undefined && p.role !== '' ? { role: p.role } : {}),
    }));
  const artists: MangaPerson[] = relations.people
    .filter((p) => p.kind === 'artist')
    .map((p) => ({
      name: p.name,
      ...(p.role !== null && p.role !== undefined && p.role !== '' ? { role: p.role } : {}),
    }));

  const providerMappings: MangaProviderMapping[] = relations.mappings.map((m) => ({
    id: toProviderMappingId(m.id),
    providerId: toProviderId(m.providerId),
    providerMangaId: toProviderMangaId(m.providerMangaId),
    ...(m.providerTitle !== null && m.providerTitle !== undefined && m.providerTitle !== ''
      ? { providerTitle: m.providerTitle }
      : {}),
    ...(m.providerUrl !== null && m.providerUrl !== undefined && m.providerUrl !== ''
      ? { providerUrl: m.providerUrl }
      : {}),
    ...(m.lastSyncedAt !== null && m.lastSyncedAt !== undefined && m.lastSyncedAt !== ''
      ? { lastSyncedAt: m.lastSyncedAt }
      : {}),
    ...(Array.isArray(m.availableLanguagesJson)
      ? { availableLanguages: normalizeDeclaredLanguages(m.availableLanguagesJson) }
      : {}),
  }));

  const trackingLinksOut: TrackingLink[] = relations.tracking.map((t) => ({
    service: t.service,
    externalId: t.externalId,
    ...(t.externalUrl !== null && t.externalUrl !== undefined && t.externalUrl !== ''
      ? { externalUrl: t.externalUrl }
      : {}),
    ...(t.lastSyncedAt !== null && t.lastSyncedAt !== undefined && t.lastSyncedAt !== ''
      ? { lastSyncedAt: t.lastSyncedAt }
      : {}),
  }));

  const mergedFromIds =
    row.mergedFromIdsJson !== null && row.mergedFromIdsJson !== undefined
      ? row.mergedFromIdsJson.map((id) => toMangaId(id))
      : undefined;

  const chapterSelection = parseContentSelection(row.chapterSelectionJson);
  const demographic = parseMangaDemographic(row.demographic);

  return {
    id: toMangaId(row.id),
    canonicalTitle: row.canonicalTitle,
    alternativeTitles,
    authors,
    artists,
    tags: [...relations.tags],
    status: row.status as MangaIdentity['status'],
    contentRating: row.contentRating as MangaIdentity['contentRating'],
    providerMappings,
    defaultProviderMappingId: toProviderMappingId(row.defaultProviderMappingId),
    merged: row.merged,
    ...(row.language !== null && row.language !== undefined && row.language !== ''
      ? { language: row.language }
      : {}),
    ...(row.description !== null && row.description !== undefined && row.description !== ''
      ? { description: row.description }
      : {}),
    ...(row.coverImageUrl !== null && row.coverImageUrl !== undefined && row.coverImageUrl !== ''
      ? { coverImageUrl: row.coverImageUrl }
      : {}),
    ...(row.preferredChapterSourceId !== null &&
    row.preferredChapterSourceId !== undefined &&
    row.preferredChapterSourceId !== ''
      ? { preferredChapterSourceId: toProviderMappingId(row.preferredChapterSourceId) }
      : {}),
    ...(chapterSelection !== undefined ? { chapterSelection } : {}),
    ...(row.releaseYear === null ? {} : { releaseYear: row.releaseYear }),
    ...(demographic !== undefined ? { demographic } : {}),
    ...(row.finalChapter === null ? {} : { finalChapter: row.finalChapter }),
    ...(row.userOverridesJson !== null && row.userOverridesJson !== undefined
      ? { userOverrides: row.userOverridesJson as UserTitleOverride }
      : {}),
    ...(mergedFromIds !== undefined && mergedFromIds.length > 0 ? { mergedFromIds } : {}),
    ...(trackingLinksOut.length > 0 ? { trackingLinks: trackingLinksOut } : {}),
    ...(row.createdAt !== null && row.createdAt !== undefined && row.createdAt !== ''
      ? { createdAt: row.createdAt }
      : {}),
    ...(row.updatedAt !== null && row.updatedAt !== undefined && row.updatedAt !== ''
      ? { updatedAt: row.updatedAt }
      : {}),
  };
}

function groupByManga<T extends { readonly mangaId: string }>(
  rows: readonly T[],
): Map<string, T[]> {
  const grouped = new Map<string, T[]>();
  for (const row of rows) {
    const list = grouped.get(row.mangaId);
    if (list === undefined) grouped.set(row.mangaId, [row]);
    else list.push(row);
  }
  return grouped;
}

/**
 * Batched identity read: up to seven queries per chunk instead of ~11 per
 * identity. Library and search both fan out to this.
 */
export async function getMangaIdentities(
  db: AppDrizzleDb,
  mangaIds: readonly MangaId[],
): Promise<MangaIdentity[]> {
  if (mangaIds.length === 0) return [];
  const ids = [...mangaIds];

  const rows = readIdChunks(ids, (chunk) =>
    db.select().from(mangaIdentities).where(inArray(mangaIdentities.id, chunk)).all(),
  );
  if (rows.length === 0) return [];
  const rowById = new Map(rows.map((row) => [row.id, row]));

  const foundIds = rows.map((row) => row.id);
  const mappingsRows = readIdChunks(foundIds, (chunk) =>
    db
      .select()
      .from(mangaProviderMappings)
      .where(inArray(mangaProviderMappings.mangaId, chunk))
      .all(),
  );
  const titlesRows = readIdChunks(foundIds, (chunk) =>
    db.select().from(mangaTitles).where(inArray(mangaTitles.mangaId, chunk)).all(),
  );
  const peopleRows = readIdChunks(foundIds, (chunk) =>
    db.select().from(mangaPeople).where(inArray(mangaPeople.mangaId, chunk)).all(),
  );
  const tagMemberships = readIdChunks(foundIds, (chunk) =>
    db
      .select({ mangaId: mangaTagMemberships.mangaId, tagId: mangaTagMemberships.tagId })
      .from(mangaTagMemberships)
      .where(inArray(mangaTagMemberships.mangaId, chunk))
      .all(),
  );
  const tagIds = [...new Set(tagMemberships.map((membership) => membership.tagId))];
  const tagRows = readIdChunks(tagIds, (chunk) =>
    db.select().from(mangaTags).where(inArray(mangaTags.id, chunk)).all(),
  );
  const trackingRows = readIdChunks(foundIds, (chunk) =>
    db.select().from(trackingLinks).where(inArray(trackingLinks.mangaId, chunk)).all(),
  );

  const mappingsByManga = groupByManga(mappingsRows);
  const titlesByManga = groupByManga(titlesRows);
  const peopleByManga = groupByManga(peopleRows);
  const trackingByManga = groupByManga(trackingRows);
  const tagById = new Map(tagRows.map((t) => [t.id, t]));
  const tagsByManga = new Map<string, MangaTag[]>();
  for (const membership of tagMemberships) {
    const tag = tagById.get(membership.tagId);
    if (tag === undefined) continue;
    const list = tagsByManga.get(membership.mangaId);
    const mapped: MangaTag = {
      id: tag.id,
      label: tag.label,
      ...(tag.namespace !== null && tag.namespace !== undefined && tag.namespace !== ''
        ? { namespace: tag.namespace }
        : {}),
    };
    if (list === undefined) tagsByManga.set(membership.mangaId, [mapped]);
    else list.push(mapped);
  }

  const identities: MangaIdentity[] = [];
  for (const id of ids) {
    const row = rowById.get(id);
    if (row === undefined) continue;
    identities.push(
      buildMangaIdentity(row, {
        mappings: mappingsByManga.get(id) ?? [],
        titles: titlesByManga.get(id) ?? [],
        people: peopleByManga.get(id) ?? [],
        tags: tagsByManga.get(id) ?? [],
        tracking: trackingByManga.get(id) ?? [],
      }),
    );
  }
  return identities;
}

/** A title's tag labels alone: the reader's Auto mode reads them on every open. */
export async function listMangaTagLabels(
  db: AppDrizzleDb,
  mangaId: MangaId,
): Promise<readonly string[]> {
  const rows = db
    .select({ label: mangaTags.label })
    .from(mangaTagMemberships)
    .innerJoin(mangaTags, eq(mangaTags.id, mangaTagMemberships.tagId))
    .where(eq(mangaTagMemberships.mangaId, mangaId))
    .all();
  return rows.map((row) => row.label);
}

export async function getMangaIdentity(
  db: AppDrizzleDb,
  mangaId: MangaId,
): Promise<MangaIdentity | undefined> {
  const identities = await getMangaIdentities(db, [mangaId]);
  return identities[0];
}

export interface CreateMangaIdentityInput {
  readonly canonicalTitle: string;
  readonly status: MangaIdentity['status'];
  readonly contentRating: MangaIdentity['contentRating'];
  readonly providerId: string;
  readonly providerMangaId: string;
  readonly language?: string;
}

export async function createMangaIdentityWithInitialMapping(
  db: AppDrizzleDb,
  input: CreateMangaIdentityInput,
): Promise<AppResult<{ mangaId: MangaId; mappingId: ProviderMappingId }>> {
  const mangaId = toMangaId(newId());
  const mappingId = toProviderMappingId(newId());
  const now = new Date().toISOString();

  const existing = db
    .select({ id: mangaProviderMappings.id })
    .from(mangaProviderMappings)
    .where(
      and(
        eq(mangaProviderMappings.providerId, input.providerId),
        eq(mangaProviderMappings.providerMangaId, input.providerMangaId),
      ),
    )
    .get();

  if (existing !== undefined) {
    return err(
      createAppError({
        code: 'db.identity.duplicate_mapping',
        message: 'A provider manga mapping already exists for this provider remote id.',
      }),
    );
  }

  withTransaction(db, (tx) => {
    tx.insert(mangaIdentities)
      .values({
        id: mangaId,
        canonicalTitle: input.canonicalTitle,
        status: input.status,
        contentRating: input.contentRating,
        merged: false,
        defaultProviderMappingId: mappingId,
        ...(input.language !== undefined ? { language: input.language } : {}),
        createdAt: now,
        updatedAt: now,
      })
      .run();

    tx.insert(mangaProviderMappings)
      .values({
        id: mappingId,
        mangaId,
        providerId: input.providerId,
        providerMangaId: input.providerMangaId,
      })
      .run();

    // The identity and its first mapping enqueue in the same transaction, so a second
    // device can rebuild the title before any dependent arrives (identities, then maps).
    const identity = tx.select().from(mangaIdentities).where(eq(mangaIdentities.id, mangaId)).get();
    if (identity !== undefined) {
      enqueueRecordUpsert(tx, 'manga_identities', mangaId, identityPayload(identity));
    }
    const mapping = tx
      .select()
      .from(mangaProviderMappings)
      .where(eq(mangaProviderMappings.id, mappingId))
      .get();
    if (mapping !== undefined) {
      enqueueRecordUpsert(
        tx,
        'manga_provider_mappings',
        providerMappingKey(input.providerId, input.providerMangaId),
        mappingPayload(mapping),
      );
    }
  });

  return ok({ mangaId, mappingId });
}

export interface AddProviderMappingInput {
  readonly mangaId: MangaId;
  readonly providerId: string;
  readonly providerMangaId: string;
  readonly providerTitle?: string;
  readonly providerUrl?: string;
}

export async function addProviderMapping(
  db: AppDrizzleDb,
  input: AddProviderMappingInput,
): Promise<AppResult<ProviderMappingId>> {
  const existing = db
    .select({ id: mangaProviderMappings.id })
    .from(mangaProviderMappings)
    .where(
      and(
        eq(mangaProviderMappings.providerId, input.providerId),
        eq(mangaProviderMappings.providerMangaId, input.providerMangaId),
      ),
    )
    .get();

  if (existing !== undefined) {
    return err(
      createAppError({
        code: 'db.identity.duplicate_mapping',
        message: 'A provider manga mapping already exists for this provider remote id.',
      }),
    );
  }

  const mappingId = toProviderMappingId(newId());
  withTransaction(db, (tx) => {
    tx.insert(mangaProviderMappings)
      .values({
        id: mappingId,
        mangaId: input.mangaId,
        providerId: input.providerId,
        providerMangaId: input.providerMangaId,
        ...(input.providerTitle !== undefined ? { providerTitle: input.providerTitle } : {}),
        ...(input.providerUrl !== undefined ? { providerUrl: input.providerUrl } : {}),
      })
      .run();
    const mapping = tx
      .select()
      .from(mangaProviderMappings)
      .where(eq(mangaProviderMappings.id, mappingId))
      .get();
    if (mapping !== undefined) {
      enqueueRecordUpsert(
        tx,
        'manga_provider_mappings',
        providerMappingKey(input.providerId, input.providerMangaId),
        mappingPayload(mapping),
      );
    }
  });

  return ok(mappingId);
}

export async function setDefaultProviderMapping(
  db: AppDrizzleDb,
  mangaId: MangaId,
  mappingId: ProviderMappingId,
): Promise<AppResult<void>> {
  const mapping = db
    .select({ id: mangaProviderMappings.id })
    .from(mangaProviderMappings)
    .where(and(eq(mangaProviderMappings.id, mappingId), eq(mangaProviderMappings.mangaId, mangaId)))
    .get();

  if (mapping === undefined) {
    return err(
      createAppError({
        code: 'db.identity.mapping_not_found',
        message: 'Provider mapping does not exist for this manga.',
      }),
    );
  }

  withTransaction(db, (tx) => {
    tx.update(mangaIdentities)
      .set({ defaultProviderMappingId: mappingId, updatedAt: new Date().toISOString() })
      .where(eq(mangaIdentities.id, mangaId))
      .run();
    enqueueIdentity(tx, mangaId);
  });

  // A library entry with no active mapping follows the default. Changing the default
  // therefore changes which chapters its unread count covers, and the stored count must
  // follow or the unread sort ranks it by the previous provider.
  const entry = await getLibraryEntryForManga(db, mangaId);
  if (entry !== undefined && entry.activeProviderMappingId === undefined) {
    await recomputeLibraryUnreadCounts(db, [entry]);
  }

  return ok(undefined);
}

export async function setPreferredChapterSource(
  db: AppDrizzleDb,
  mangaId: MangaId,
  mappingId: ProviderMappingId | undefined,
): Promise<AppResult<void>> {
  if (mappingId !== undefined) {
    const mapping = db
      .select({ id: mangaProviderMappings.id })
      .from(mangaProviderMappings)
      .where(
        and(eq(mangaProviderMappings.id, mappingId), eq(mangaProviderMappings.mangaId, mangaId)),
      )
      .get();
    if (mapping === undefined) {
      return err(
        createAppError({
          code: 'db.identity.mapping_not_found',
          message: 'Provider mapping does not exist for this manga.',
        }),
      );
    }
  }

  withTransaction(db, (tx) => {
    tx.update(mangaIdentities)
      .set({ preferredChapterSourceId: mappingId ?? null, updatedAt: new Date().toISOString() })
      .where(eq(mangaIdentities.id, mangaId))
      .run();
    enqueueIdentity(tx, mangaId);
  });

  return ok(undefined);
}

/**
 * Sets one title's chapter languages; `undefined` follows the source and app settings again.
 * The library's unread count follows the languages the title is read in.
 */
export async function setMangaChapterSelection(
  db: AppDrizzleDb,
  mangaId: MangaId,
  selection: ContentSelection | undefined,
): Promise<AppResult<void>> {
  const parsed = selection === undefined ? null : parseContentSelection(selection);
  if (parsed === undefined) {
    return err(
      createAppError({
        code: 'db.identity.chapter_selection_invalid',
        message: 'Chapter languages must be all languages or a list of language codes.',
      }),
    );
  }

  const updated = withTransaction(db, (tx) => {
    const row = tx
      .select({ id: mangaIdentities.id })
      .from(mangaIdentities)
      .where(eq(mangaIdentities.id, mangaId))
      .get();
    if (row === undefined) return false;
    tx.update(mangaIdentities)
      .set({ chapterSelectionJson: parsed, updatedAt: new Date().toISOString() })
      .where(eq(mangaIdentities.id, mangaId))
      .run();
    enqueueIdentity(tx, mangaId);
    return true;
  });
  if (!updated) {
    return err(
      createAppError({ code: 'db.identity.not_found', message: 'Manga identity does not exist.' }),
    );
  }

  const entry = await getLibraryEntryForManga(db, mangaId);
  if (entry !== undefined) await recomputeLibraryUnreadCounts(db, [entry]);
  return ok(undefined);
}

function httpUrl(value: string): string | undefined {
  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

/** Sets or clears the custom cover while keeping every other user override intact. */
export async function setMangaCoverOverride(
  db: AppDrizzleDb,
  mangaId: MangaId,
  coverImageUrl: string | undefined,
): Promise<AppResult<void>> {
  const row = db
    .select({ userOverridesJson: mangaIdentities.userOverridesJson })
    .from(mangaIdentities)
    .where(eq(mangaIdentities.id, mangaId))
    .get();
  if (row === undefined) {
    return err(
      createAppError({ code: 'db.identity.missing', message: 'Manga identity was not found.' }),
    );
  }

  const overrides: Record<string, unknown> = { ...(row.userOverridesJson ?? {}) };
  if (coverImageUrl === undefined) {
    delete overrides.coverImageUrl;
  } else {
    const validated = httpUrl(coverImageUrl);
    if (validated === undefined) {
      return err(
        createAppError({
          code: 'db.identity.invalid_cover_url',
          message: 'Cover image URL must be an http(s) URL.',
        }),
      );
    }
    overrides.coverImageUrl = validated;
  }

  withTransaction(db, (tx) => {
    tx.update(mangaIdentities)
      .set({
        userOverridesJson: Object.keys(overrides).length === 0 ? null : overrides,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(mangaIdentities.id, mangaId))
      .run();
    enqueueIdentity(tx, mangaId);
  });

  return ok(undefined);
}

export async function markIdentityMerged(
  db: AppDrizzleDb,
  mangaId: MangaId,
  mergedFromIds: readonly MangaId[],
): Promise<void> {
  withTransaction(db, (tx) => {
    tx.update(mangaIdentities)
      .set({
        merged: true,
        mergedFromIdsJson: mergedFromIds.map((id) => id),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(mangaIdentities.id, mangaId))
      .run();
    enqueueIdentity(tx, mangaId);
  });
}

export async function clearIdentityMergeMetadata(
  db: AppDrizzleDb,
  mangaId: MangaId,
): Promise<void> {
  withTransaction(db, (tx) => {
    tx.update(mangaIdentities)
      .set({
        merged: false,
        mergedFromIdsJson: null,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(mangaIdentities.id, mangaId))
      .run();
    enqueueIdentity(tx, mangaId);
  });
}

export async function listMangaIdentities(db: AppDrizzleDb): Promise<MangaIdentity[]> {
  const rows = db.select({ id: mangaIdentities.id }).from(mangaIdentities).all();
  return getMangaIdentities(
    db,
    rows.map((row) => toMangaId(row.id)),
  );
}

/**
 * Saves the names, people and tags a source gave. Other titles only ever gain, so a name the
 * reader can search by never goes. People and tags follow the source, except on a merged title,
 * where another source gave some of them. What the source left out stays as it is.
 */
function saveSourceRelations(tx: AppDrizzleDb, identity: MangaIdentity, merged: boolean): void {
  const mangaId = identity.id;
  const names = new Set([
    identity.canonicalTitle,
    ...tx
      .select({ value: mangaTitles.value })
      .from(mangaTitles)
      .where(eq(mangaTitles.mangaId, mangaId))
      .all()
      .map((row) => row.value),
  ]);
  for (const { value, locale } of identity.alternativeTitles) {
    if (names.has(value)) continue;
    names.add(value);
    tx.insert(mangaTitles)
      .values({ id: newId(), mangaId, value, locale: locale ?? null })
      .run();
  }

  for (const [kind, people] of [
    ['author', identity.authors],
    ['artist', identity.artists],
  ] as const) {
    if (people.length === 0) continue;
    const ofKind = and(eq(mangaPeople.mangaId, mangaId), eq(mangaPeople.kind, kind));
    if (!merged) tx.delete(mangaPeople).where(ofKind).run();
    const known = new Set(
      tx
        .select({ name: mangaPeople.name })
        .from(mangaPeople)
        .where(ofKind)
        .all()
        .map((row) => row.name),
    );
    for (const { name, role } of people) {
      if (known.has(name)) continue;
      known.add(name);
      tx.insert(mangaPeople)
        .values({ id: newId(), mangaId, name, kind, role: role ?? null })
        .run();
    }
  }

  if (identity.tags.length === 0) return;
  if (!merged) {
    tx.delete(mangaTagMemberships).where(eq(mangaTagMemberships.mangaId, mangaId)).run();
  }
  for (const { id, label, namespace } of identity.tags) {
    const tagId = id ?? label.toLowerCase();
    tx.insert(mangaTags)
      .values({ id: tagId, label, namespace: namespace ?? null })
      .onConflictDoNothing()
      .run();
    tx.insert(mangaTagMemberships).values({ mangaId, tagId }).onConflictDoNothing().run();
  }
}

/** Insert or update a manga identity, its provider mappings and what its source says about it. */
export async function upsertMangaIdentity(
  db: AppDrizzleDb,
  identity: MangaIdentity,
): Promise<void> {
  const now = new Date().toISOString();
  withTransaction(db, (tx) => {
    const existing = tx
      .select({ merged: mangaIdentities.merged })
      .from(mangaIdentities)
      .where(eq(mangaIdentities.id, identity.id))
      .get();

    if (existing === undefined) {
      tx.insert(mangaIdentities)
        .values({
          id: identity.id,
          canonicalTitle: identity.canonicalTitle,
          status: identity.status,
          contentRating: identity.contentRating,
          merged: identity.merged,
          defaultProviderMappingId: identity.defaultProviderMappingId,
          ...(identity.language !== undefined ? { language: identity.language } : {}),
          ...(identity.description !== undefined ? { description: identity.description } : {}),
          ...(identity.coverImageUrl !== undefined
            ? { coverImageUrl: identity.coverImageUrl }
            : {}),
          ...(identity.releaseYear !== undefined ? { releaseYear: identity.releaseYear } : {}),
          ...(identity.demographic !== undefined ? { demographic: identity.demographic } : {}),
          ...(identity.finalChapter !== undefined ? { finalChapter: identity.finalChapter } : {}),
          createdAt: identity.createdAt ?? now,
          updatedAt: now,
        })
        .run();
    } else {
      tx.update(mangaIdentities)
        .set({
          canonicalTitle: identity.canonicalTitle,
          // A source that stopped saying does not take back what it said before.
          ...(identity.status === 'unknown' ? {} : { status: identity.status }),
          contentRating: identity.contentRating,
          ...(identity.description !== undefined ? { description: identity.description } : {}),
          ...(identity.coverImageUrl !== undefined
            ? { coverImageUrl: identity.coverImageUrl }
            : {}),
          ...(identity.releaseYear !== undefined ? { releaseYear: identity.releaseYear } : {}),
          ...(identity.demographic !== undefined ? { demographic: identity.demographic } : {}),
          ...(identity.finalChapter !== undefined ? { finalChapter: identity.finalChapter } : {}),
          updatedAt: now,
        })
        .where(eq(mangaIdentities.id, identity.id))
        .run();
    }
    saveSourceRelations(tx, identity, existing?.merged === true);

    for (const mapping of identity.providerMappings) {
      const mappingRow = tx
        .select({ id: mangaProviderMappings.id })
        .from(mangaProviderMappings)
        .where(eq(mangaProviderMappings.id, mapping.id))
        .get();

      if (mappingRow === undefined) {
        tx.insert(mangaProviderMappings)
          .values({
            id: mapping.id,
            mangaId: identity.id,
            providerId: mapping.providerId,
            providerMangaId: mapping.providerMangaId,
            ...(mapping.providerTitle !== undefined
              ? { providerTitle: mapping.providerTitle }
              : {}),
            ...(mapping.providerUrl !== undefined ? { providerUrl: mapping.providerUrl } : {}),
            ...(mapping.availableLanguages !== undefined
              ? { availableLanguagesJson: mapping.availableLanguages }
              : {}),
            lastSyncedAt: now,
          })
          .run();
      } else {
        tx.update(mangaProviderMappings)
          .set({
            ...(mapping.providerTitle !== undefined
              ? { providerTitle: mapping.providerTitle }
              : {}),
            ...(mapping.providerUrl !== undefined ? { providerUrl: mapping.providerUrl } : {}),
            ...(mapping.availableLanguages !== undefined
              ? { availableLanguagesJson: mapping.availableLanguages }
              : {}),
            lastSyncedAt: now,
          })
          .where(eq(mangaProviderMappings.id, mapping.id))
          .run();
      }
    }
  });
}
