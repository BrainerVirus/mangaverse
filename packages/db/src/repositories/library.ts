import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import type { AppResult } from '@app/shared';
import {
  compareLibraryCategories,
  defaultLibraryCollator,
  createAppError,
  categoryMembershipKey,
  err,
  ok,
  toCategoryId,
  toChapterId,
  toLibraryEntryId,
  toMangaId,
  toProviderId,
  toProviderMappingId,
  type CategoryId,
  type ChapterId,
  type LibraryCategory,
  type LibraryEntry,
  type LibraryEntryId,
  type LibraryFilter,
  type LibraryShelfPredicate,
  type LibrarySort,
  type LibrarySortKey,
  type LibraryStatus,
  type MangaId,
  type ProviderId,
  type ProviderMappingId,
} from '@app/shared';
import type { AppDrizzleDb } from '../adapter.js';
import { readIdChunks } from '../read-id-chunks.js';
import { withTransaction } from '../transactions.js';
import { enqueueRecordDelete, enqueueRecordUpsert } from '../sync/local-state.js';
import { categoryPayload, libraryEntryPayload, membershipPayload } from '../sync/payloads.js';
import { getLibraryUnreadCounts } from '../library-unread.js';
import { recomputeLibraryUnreadCounts } from './library-activity.js';
import {
  libraryEntryFilter,
  libraryEntryIdFilter,
  libraryIdentityJoin,
  sortableTitle,
} from '../library-filter.js';
import {
  categories,
  chapterReadState,
  chapters,
  libraryCategoryMemberships,
  libraryEntries,
  mangaIdentities,
  mangaProviderMappings,
} from '../schema.js';

function newId(): string {
  return crypto.randomUUID();
}

// --- Sync outbox hooks -----------------------------------------------------
// Each hook reads the just-written row(s) and enqueues a portable projection. They are
// no-ops when no account is signed in, so a local-only library is unchanged.

function enqueueLibraryEntryRow(db: AppDrizzleDb, mangaId: string): void {
  const row = db.select().from(libraryEntries).where(eq(libraryEntries.mangaId, mangaId)).get();
  if (row !== undefined) {
    enqueueRecordUpsert(db, 'library_entries', mangaId, libraryEntryPayload(row));
  }
}

function enqueueCategoryRow(db: AppDrizzleDb, categoryId: string): void {
  const row = db.select().from(categories).where(eq(categories.id, categoryId)).get();
  if (row !== undefined) {
    enqueueRecordUpsert(db, 'categories', categoryId, categoryPayload(row));
  }
}

function enqueueMembershipRow(db: AppDrizzleDb, mangaId: string, categoryId: string): void {
  enqueueRecordUpsert(
    db,
    'library_category_memberships',
    categoryMembershipKey(mangaId, categoryId),
    membershipPayload(mangaId, categoryId),
  );
}

/** Category ids currently attached to an entry, read before a change to tombstone removals. */
function membershipCategoryIds(db: AppDrizzleDb, entryId: string): Set<string> {
  return new Set(
    db
      .select({ categoryId: libraryCategoryMemberships.categoryId })
      .from(libraryCategoryMemberships)
      .where(eq(libraryCategoryMemberships.libraryEntryId, entryId))
      .all()
      .map((row) => row.categoryId),
  );
}

/** Enqueues the entry and its memberships, tombstoning any category that left. */
function enqueueEntryWithMemberships(
  db: AppDrizzleDb,
  mangaId: string,
  entryId: string,
  removedCategoryIds: readonly string[],
): void {
  enqueueLibraryEntryRow(db, mangaId);
  const current = membershipCategoryIds(db, entryId);
  for (const categoryId of current) enqueueMembershipRow(db, mangaId, categoryId);
  for (const categoryId of removedCategoryIds) {
    if (current.has(categoryId)) continue;
    enqueueRecordDelete(
      db,
      'library_category_memberships',
      categoryMembershipKey(mangaId, categoryId),
    );
  }
}

/** entry id -> identity UUID for the entries that exist, in bounded reads. */
function entryMangaIdMap(
  db: AppDrizzleDb,
  entryIds: readonly LibraryEntryId[],
): Map<string, string> {
  const map = new Map<string, string>();
  readIdChunks(entryIds, (chunk) =>
    db
      .select({ id: libraryEntries.id, mangaId: libraryEntries.mangaId })
      .from(libraryEntries)
      .where(inArray(libraryEntries.id, chunk))
      .all(),
  ).forEach((row) => map.set(row.id, row.mangaId));
  return map;
}

async function categoryIdsForEntry(
  db: AppDrizzleDb,
  entryId: LibraryEntryId,
): Promise<CategoryId[]> {
  const rows = db
    .select({ categoryId: libraryCategoryMemberships.categoryId })
    .from(libraryCategoryMemberships)
    .where(eq(libraryCategoryMemberships.libraryEntryId, entryId))
    .all();
  return rows.map((r) => toCategoryId(r.categoryId));
}

function mapLibraryEntry(
  row: typeof libraryEntries.$inferSelect,
  categoryIds: readonly CategoryId[],
): LibraryEntry {
  return {
    id: toLibraryEntryId(row.id),
    mangaId: toMangaId(row.mangaId),
    favorite: row.favorite,
    categoryIds: [...categoryIds],
    status: row.status as LibraryEntry['status'],
    unreadCount: row.unreadCount,
    ...(row.lastReadChapterId !== null &&
    row.lastReadChapterId !== undefined &&
    row.lastReadChapterId !== ''
      ? { lastReadChapterId: toChapterId(row.lastReadChapterId) }
      : {}),
    ...(row.activeProviderMappingId !== null &&
    row.activeProviderMappingId !== undefined &&
    row.activeProviderMappingId !== ''
      ? { activeProviderMappingId: toProviderMappingId(row.activeProviderMappingId) }
      : {}),
    ...(row.progressPercent !== null && row.progressPercent !== undefined
      ? { progressPercent: row.progressPercent }
      : {}),
    ...(row.notes !== null && row.notes !== undefined && row.notes !== ''
      ? { notes: row.notes }
      : {}),
    ...(row.addedAt !== null && row.addedAt !== undefined && row.addedAt !== ''
      ? { addedAt: row.addedAt }
      : {}),
    ...(row.updatedAt !== null && row.updatedAt !== undefined && row.updatedAt !== ''
      ? { updatedAt: row.updatedAt }
      : {}),
  };
}

export async function toLibraryEntry(
  db: AppDrizzleDb,
  row: typeof libraryEntries.$inferSelect,
): Promise<LibraryEntry> {
  const categoryIds = await categoryIdsForEntry(db, toLibraryEntryId(row.id));
  return mapLibraryEntry(row, categoryIds);
}

/** One membership read per chunk instead of one per entry. */
function categoryIdsByEntry(
  db: AppDrizzleDb,
  entryIds: readonly LibraryEntryId[],
): Map<string, CategoryId[]> {
  const grouped = new Map<string, CategoryId[]>();
  if (entryIds.length === 0) return grouped;

  const rows = readIdChunks(entryIds, (chunk) =>
    db
      .select({
        libraryEntryId: libraryCategoryMemberships.libraryEntryId,
        categoryId: libraryCategoryMemberships.categoryId,
      })
      .from(libraryCategoryMemberships)
      .where(inArray(libraryCategoryMemberships.libraryEntryId, chunk))
      .all(),
  );

  for (const row of rows) {
    const list = grouped.get(row.libraryEntryId);
    const categoryId = toCategoryId(row.categoryId);
    if (list === undefined) grouped.set(row.libraryEntryId, [categoryId]);
    else list.push(categoryId);
  }
  return grouped;
}

/** One page of the library: rows in the asked order, and how many rows match in total. */
export interface LibraryEntryPage {
  readonly items: LibraryEntry[];
  readonly total: number;
}

export interface LibraryEntryPageQuery {
  readonly filter?: LibraryFilter;
  /** Optional smart-shelf predicate ANDed with the manual filter. */
  readonly predicate?: LibraryShelfPredicate;
  readonly sort?: LibrarySort;
  /**
   * Narrows the page and its total to these titles, on top of the filter: a window reads the
   * rows a change named, in the view's order, without reading the view.
   */
  readonly entryIds?: readonly string[];
  /** Rows to return; `UNBOUNDED_PAGE` asks for every match (backup and export only). */
  readonly limit: number;
  readonly offset?: number;
}

/** SQLite treats a negative limit as "no limit". */
const UNBOUNDED_PAGE = -1;

/** Live chapter counts for the page's rows only; the stored count is the fallback. */
async function withLiveUnread(
  db: AppDrizzleDb,
  entries: readonly LibraryEntry[],
): Promise<LibraryEntry[]> {
  if (entries.length === 0) return [];
  const live = await getLibraryUnreadCounts(db, entries);
  return entries.map((entry) => {
    const stats = live.get(entry.id);
    return stats === undefined ||
      stats.chapterCount === 0 ||
      stats.unreadCount === entry.unreadCount
      ? entry
      : { ...entry, unreadCount: stats.unreadCount };
  });
}

/**
 * The value a sort ranks by, or NULL when the row has none. Missing values rank last
 * in both directions, so a direction flip never lifts them to the top.
 */
function libraryEntrySortValue(key: LibrarySortKey): SQL {
  switch (key) {
    case 'title':
      return sql`nullif(${sortableTitle(sql`${mangaIdentities.canonicalTitle}`)}, '')`;
    case 'last_updated':
      return sql`nullif(${libraryEntries.updatedAt}, '')`;
    case 'unread':
      return sql`${libraryEntries.unreadCount}`;
    case 'progress':
      return sql`${libraryEntries.progressPercent}`;
    case 'provider':
      // The provider a title is filed under: active mapping, manga default, then any.
      return sql`coalesce(
        (SELECT mapping.provider_id FROM manga_provider_mappings mapping
          WHERE mapping.id = ${libraryEntries.activeProviderMappingId}),
        (SELECT mapping.provider_id FROM manga_provider_mappings mapping
          WHERE mapping.id = ${mangaIdentities.defaultProviderMappingId}),
        (SELECT mapping.provider_id FROM manga_provider_mappings mapping
          WHERE mapping.manga_id = ${libraryEntries.mangaId}
          ORDER BY mapping.rowid LIMIT 1)
      )`;
    case 'last_read':
      // Reading time, then the resume stamp a restored backup may carry alone.
      return sql`coalesce(
        (SELECT nullif(max(read_state.updated_at), '') FROM chapter_read_state read_state
          WHERE read_state.manga_id = ${libraryEntries.mangaId}),
        CASE
          WHEN ${libraryEntries.lastReadChapterId} IS NULL
            OR ${libraryEntries.lastReadChapterId} = ''
          THEN NULL
          ELSE nullif(${libraryEntries.updatedAt}, '')
        END
      )`;
    case 'date_added':
      return sql`nullif(${libraryEntries.addedAt}, '')`;
  }
}

/** Missing values last, then the value in the asked direction, then the id as a stable tie. */
function libraryEntryOrder(sort: LibrarySort | undefined): SQL[] {
  const direction = sort?.direction ?? 'desc';
  const value = libraryEntrySortValue(sort?.key ?? 'date_added');
  return [
    sql`(${value} IS NULL) ASC`,
    direction === 'asc' ? sql`${value} ASC` : sql`${value} DESC`,
    sql`${libraryEntries.id} ASC`,
  ];
}

function libraryEntryPageWhere(query: LibraryEntryPageQuery): SQL | undefined {
  const filter = libraryEntryFilter(query.filter, query.predicate);
  return query.entryIds === undefined ? filter : and(filter, libraryEntryIdFilter(query.entryIds));
}

function libraryEntryCountQuery(db: AppDrizzleDb, query: LibraryEntryPageQuery) {
  return db
    .select({ total: sql<number>`count(*)` })
    .from(libraryEntries)
    .leftJoin(mangaIdentities, eq(mangaIdentities.id, libraryEntries.mangaId))
    .where(libraryEntryPageWhere(query))
    .get();
}

function libraryEntryPageQuery(db: AppDrizzleDb, query: LibraryEntryPageQuery) {
  return db
    .select({ entry: libraryEntries })
    .from(libraryEntries)
    .leftJoin(mangaIdentities, eq(mangaIdentities.id, libraryEntries.mangaId))
    .where(libraryEntryPageWhere(query))
    .orderBy(...libraryEntryOrder(query.sort))
    .limit(Math.trunc(query.limit))
    .offset(query.offset ?? 0);
}

export async function listLibraryCategories(db: AppDrizzleDb): Promise<LibraryCategory[]> {
  const rows = db.select().from(categories).all();
  return rows
    .map((row) => ({
      id: toCategoryId(row.id),
      name: row.name,
      ...(row.color !== null && row.color !== undefined && row.color !== ''
        ? { color: row.color }
        : {}),
      ...(row.pinned ? { pinned: true } : {}),
      ...(row.sortIndex !== null && row.sortIndex !== undefined
        ? { sortIndex: row.sortIndex }
        : {}),
      ...(row.createdAt !== null && row.createdAt !== undefined && row.createdAt !== ''
        ? { createdAt: row.createdAt }
        : {}),
      ...(row.updatedAt !== null && row.updatedAt !== undefined && row.updatedAt !== ''
        ? { updatedAt: row.updatedAt }
        : {}),
    }))
    .sort(compareLibraryCategories);
}

/** A page of the library, filtered, ordered and bounded by SQLite, with the total match count. */
export async function listLibraryEntryPage(
  db: AppDrizzleDb,
  query: LibraryEntryPageQuery,
): Promise<LibraryEntryPage> {
  const total = libraryEntryCountQuery(db, query)?.total ?? 0;
  if (query.limit === 0) return { items: [], total };

  const rows = libraryEntryPageQuery(db, query).all();
  const categoriesByEntry = categoryIdsByEntry(
    db,
    rows.map((row) => toLibraryEntryId(row.entry.id)),
  );
  const entries = rows.map((row) =>
    mapLibraryEntry(row.entry, categoriesByEntry.get(row.entry.id) ?? []),
  );
  return { items: await withLiveUnread(db, entries), total };
}

/**
 * The whole library, for backup, export and update checks. A page asks the host for one
 * bounded window; only callers that need every row use this unbounded form.
 */
export async function listLibraryEntries(
  db: AppDrizzleDb,
  options?: {
    readonly filter?: LibraryFilter;
    readonly predicate?: LibraryShelfPredicate;
    readonly sort?: LibrarySort;
  },
): Promise<LibraryEntry[]> {
  const page = await listLibraryEntryPage(db, {
    ...(options?.filter === undefined ? {} : { filter: options.filter }),
    ...(options?.predicate === undefined ? {} : { predicate: options.predicate }),
    ...(options?.sort === undefined ? {} : { sort: options.sort }),
    limit: UNBOUNDED_PAGE,
  });
  return page.items;
}

/**
 * Recently read entries for resume surfaces, newest reading progress first.
 * `chapter_read_state.updated_at` is the progress event timestamp, so favorite,
 * status and mapping writes that bump `library_entries.updated_at` do not move
 * the list; entries without a read-state row fall back to the library timestamp.
 */
export async function listRecentlyReadLibraryEntries(
  db: AppDrizzleDb,
  limit: number,
): Promise<LibraryEntry[]> {
  if (limit <= 0) return [];

  const rows = db
    .select({ entry: libraryEntries })
    .from(libraryEntries)
    .leftJoin(chapterReadState, eq(chapterReadState.chapterId, libraryEntries.lastReadChapterId))
    .where(
      sql`${libraryEntries.lastReadChapterId} IS NOT NULL AND ${libraryEntries.lastReadChapterId} != ''`,
    )
    .orderBy(
      sql`COALESCE(NULLIF(${chapterReadState.updatedAt}, ''), NULLIF(${libraryEntries.updatedAt}, '')) DESC`,
    )
    .limit(limit)
    .all();

  const categoriesByEntry = categoryIdsByEntry(
    db,
    rows.map((row) => toLibraryEntryId(row.entry.id)),
  );
  return rows.map((row) => mapLibraryEntry(row.entry, categoriesByEntry.get(row.entry.id) ?? []));
}

export interface LibraryOverviewQuery {
  readonly filter?: LibraryFilter;
  /** Optional smart-shelf predicate ANDed with the manual filter. */
  readonly predicate?: LibraryShelfPredicate;
  /** Top N only: the overview must never read every title's chapters. */
  readonly limit: number;
}

/** The mapping a title reads from: its active mapping, else the manga default. */
function effectiveMappingId(): SQL {
  return sql`coalesce(
    nullif(${libraryEntries.activeProviderMappingId}, ''),
    nullif(${mangaIdentities.defaultProviderMappingId}, '')
  )`;
}

/** The newest chapter on the effective mapping, falling back to any mapping when it has none. */
function latestChapterIdSql(): SQL {
  const effective = effectiveMappingId();
  return sql`coalesce(
    (SELECT c.id FROM chapters c
      WHERE c.manga_id = ${libraryEntries.mangaId}
        AND c.provider_mapping_id = ${effective}
      ORDER BY c.chapter_index DESC LIMIT 1),
    (SELECT c.id FROM chapters c
      WHERE c.manga_id = ${libraryEntries.mangaId}
      ORDER BY c.chapter_index DESC LIMIT 1)
  )`;
}

/**
 * Whether the effective mapping (or every mapping when it has none) still has a chapter
 * without a completed read state. `EXISTS` stops at the first unread chapter, so the
 * overview can keep its live "unread" semantics without counting every title's chapters.
 */
function hasUnreadChapterSql(): SQL {
  const effective = effectiveMappingId();
  const scopedUnread = sql`EXISTS (
    SELECT 1 FROM chapters c
    LEFT JOIN chapter_read_state read ON read.chapter_id = c.id
    WHERE c.manga_id = ${libraryEntries.mangaId}
      AND c.provider_mapping_id = ${effective}
      AND (read.completed IS NULL OR read.completed = 0)
  )`;
  const anyUnread = sql`EXISTS (
    SELECT 1 FROM chapters c
    LEFT JOIN chapter_read_state read ON read.chapter_id = c.id
    WHERE c.manga_id = ${libraryEntries.mangaId}
      AND (read.completed IS NULL OR read.completed = 0)
  )`;
  return sql`CASE
    WHEN EXISTS (
      SELECT 1 FROM chapters c
      WHERE c.manga_id = ${libraryEntries.mangaId}
        AND c.provider_mapping_id = ${effective}
    ) THEN ${scopedUnread}
    ELSE ${anyUnread}
  END`;
}

async function entriesWithCategories(
  db: AppDrizzleDb,
  rows: readonly (typeof libraryEntries.$inferSelect)[],
): Promise<LibraryEntry[]> {
  const categoriesByEntry = categoryIdsByEntry(
    db,
    rows.map((row) => toLibraryEntryId(row.id)),
  );
  return rows.map((row) => mapLibraryEntry(row, categoriesByEntry.get(row.id) ?? []));
}

/**
 * Continue reading, bounded in SQL: titles with a resume chapter, newest reading event
 * first. `last_read` uses the same value as the page sort, so the shelf and the "last read"
 * sort agree. Missing read times rank last.
 */
export async function listLibraryContinueReading(
  db: AppDrizzleDb,
  query: LibraryOverviewQuery,
): Promise<LibraryEntry[]> {
  const limit = Math.trunc(query.limit);
  if (limit <= 0) return [];

  const lastReadAt = libraryEntrySortValue('last_read');
  const rows = db
    .select({ entry: libraryEntries })
    .from(libraryEntries)
    .leftJoin(mangaIdentities, libraryIdentityJoin)
    .where(
      and(
        libraryEntryFilter(query.filter, query.predicate),
        sql`${libraryEntries.lastReadChapterId} IS NOT NULL
          AND ${libraryEntries.lastReadChapterId} != ''`,
      ),
    )
    .orderBy(
      sql`(${lastReadAt} IS NULL) ASC`,
      sql`${lastReadAt} DESC`,
      sql`${sortableTitle(sql`${mangaIdentities.canonicalTitle}`)} ASC`,
      sql`${libraryEntries.id} ASC`,
    )
    .limit(limit)
    .all();
  return entriesWithCategories(
    db,
    rows.map((row) => row.entry),
  );
}

/**
 * Recently updated, bounded in SQL: unread titles whose newest chapter is past the last
 * read one, newest release first. The latest chapter and the unread test are correlated
 * index lookups per candidate, not a read of every title's chapters. Same selection as the
 * old JavaScript pass: an entry with no last-read chapter, or one on another mapping,
 * counts as updated.
 */
export async function listLibraryRecentlyUpdated(
  db: AppDrizzleDb,
  query: LibraryOverviewQuery,
): Promise<LibraryEntry[]> {
  const limit = Math.trunc(query.limit);
  if (limit <= 0) return [];

  const latest = alias(chapters, 'latest_chapter');
  const lastRead = alias(chapters, 'last_read_chapter');
  const latestId = latestChapterIdSql();
  const latestUpdatedAt = sql`coalesce(
    nullif(${latest.publishedAt}, ''),
    nullif(${latest.createdAt}, '')
  )`;

  const rows = db
    .select({ entry: libraryEntries })
    .from(libraryEntries)
    .leftJoin(mangaIdentities, libraryIdentityJoin)
    .leftJoin(latest, sql`${latest.id} = ${latestId}`)
    .leftJoin(lastRead, eq(lastRead.id, libraryEntries.lastReadChapterId))
    .where(
      and(
        libraryEntryFilter(query.filter, query.predicate),
        sql`${hasUnreadChapterSql()}`,
        sql`${latest.id} IS NOT NULL`,
        sql`NOT (
          ${lastRead.id} IS NOT NULL
          AND ${lastRead.providerMappingId} = ${latest.providerMappingId}
          AND ${latest.chapterIndex} <= ${lastRead.chapterIndex}
        )`,
      ),
    )
    .orderBy(
      sql`(${latestUpdatedAt} IS NULL) ASC`,
      sql`${latestUpdatedAt} DESC`,
      sql`${latest.chapterIndex} DESC`,
      sql`${sortableTitle(sql`${mangaIdentities.canonicalTitle}`)} ASC`,
      sql`${libraryEntries.id} ASC`,
    )
    .limit(limit)
    .all();
  return entriesWithCategories(
    db,
    rows.map((row) => row.entry),
  );
}

export async function listLibraryProviderIds(db: AppDrizzleDb): Promise<ProviderId[]> {
  const rows = db
    .select({ providerId: mangaProviderMappings.providerId })
    .from(mangaProviderMappings)
    .innerJoin(libraryEntries, eq(libraryEntries.mangaId, mangaProviderMappings.mangaId))
    .all();
  return [...new Set(rows.map((row) => row.providerId))]
    .sort(defaultLibraryCollator.compare)
    .map(toProviderId);
}

/** One library title whose effective source mapping reads from a provider. */
export interface ProviderAffectedTitle {
  readonly entryId: LibraryEntryId;
  readonly mangaId: MangaId;
  readonly title: string;
  readonly providerMappingId: ProviderMappingId;
  readonly providerMangaId: string;
  readonly unreadCount: number;
}

/**
 * Library titles whose effective mapping points at `providerId`, mirroring the
 * update queue's resolution: the active mapping wins, then the manga default,
 * then the first mapping for that title. A title counts only for the provider it
 * actually reads from, so two mappings on one title never double-list it.
 */
export async function listProviderAffectedTitles(
  db: AppDrizzleDb,
  providerId: string,
): Promise<ProviderAffectedTitle[]> {
  if (providerId.trim() === '') return [];
  const effectiveMappingId = sql`coalesce(
    (select active.id from manga_provider_mappings active
      where active.manga_id = ${libraryEntries.mangaId}
        and active.id = nullif(${libraryEntries.activeProviderMappingId}, '')
      limit 1),
    (select fallback.id from manga_provider_mappings fallback
      where fallback.manga_id = ${libraryEntries.mangaId}
        and fallback.id = nullif(${mangaIdentities.defaultProviderMappingId}, '')
      limit 1),
    (select first_mapping.id from manga_provider_mappings first_mapping
      where first_mapping.manga_id = ${libraryEntries.mangaId}
      order by first_mapping.rowid asc
      limit 1)
  )`;
  const rows = db
    .select({
      entryId: libraryEntries.id,
      mangaId: libraryEntries.mangaId,
      title: mangaIdentities.canonicalTitle,
      providerMappingId: mangaProviderMappings.id,
      providerMangaId: mangaProviderMappings.providerMangaId,
      unreadCount: libraryEntries.unreadCount,
    })
    .from(libraryEntries)
    .innerJoin(mangaIdentities, eq(mangaIdentities.id, libraryEntries.mangaId))
    .innerJoin(
      mangaProviderMappings,
      and(
        eq(mangaProviderMappings.id, effectiveMappingId),
        eq(mangaProviderMappings.providerId, providerId),
      ),
    )
    .orderBy(
      sql`${sortableTitle(sql`${mangaIdentities.canonicalTitle}`)} ASC`,
      sql`${libraryEntries.id} ASC`,
    )
    .all();
  return rows.map((row) => ({
    entryId: toLibraryEntryId(row.entryId),
    mangaId: toMangaId(row.mangaId),
    title: row.title,
    providerMappingId: toProviderMappingId(row.providerMappingId),
    providerMangaId: row.providerMangaId,
    unreadCount: row.unreadCount,
  }));
}

/** Why a title cannot get a new entry: it is unknown here, or already saved. */
function refuseNewEntry(db: AppDrizzleDb, mangaId: MangaId): AppResult<never> | undefined {
  const manga = db
    .select({ id: mangaIdentities.id })
    .from(mangaIdentities)
    .where(eq(mangaIdentities.id, mangaId))
    .get();
  if (manga === undefined) {
    return err(
      createAppError({
        code: 'db.library.manga_missing',
        message: 'Manga identity does not exist.',
      }),
    );
  }

  const existing = db
    .select({ id: libraryEntries.id })
    .from(libraryEntries)
    .where(eq(libraryEntries.mangaId, mangaId))
    .get();
  if (existing === undefined) return undefined;
  return err(
    createAppError({ code: 'db.library.duplicate', message: 'Manga is already in the library.' }),
  );
}

export async function addLibraryEntry(
  db: AppDrizzleDb,
  input: {
    readonly mangaId: MangaId;
    readonly status: LibraryEntry['status'];
    readonly id?: LibraryEntryId;
  },
): Promise<AppResult<LibraryEntryId>> {
  const refused = refuseNewEntry(db, input.mangaId);
  if (refused !== undefined) return refused;

  const id = input.id ?? toLibraryEntryId(newId());
  const now = new Date().toISOString();
  try {
    withTransaction(db, (tx) => {
      tx.insert(libraryEntries)
        .values({
          id,
          mangaId: input.mangaId,
          favorite: false,
          status: input.status,
          unreadCount: 0,
          addedAt: now,
          updatedAt: now,
        })
        .run();
      enqueueLibraryEntryRow(tx, input.mangaId);
    });
  } catch (error) {
    // Another tab can win the pre-check above; the unique index rejects the
    // losing insert here. Map it to the same error as the pre-check.
    if (isUniqueMangaViolation(error)) {
      return err(
        createAppError({
          code: 'db.library.duplicate',
          message: 'Manga is already in the library.',
        }),
      );
    }
    throw error;
  }

  return ok(id);
}

function isUniqueMangaViolation(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.message.includes('UNIQUE constraint failed: library_entries.manga_id')
  );
}

export async function removeLibraryEntry(db: AppDrizzleDb, entryId: LibraryEntryId): Promise<void> {
  const entry = db
    .select({ mangaId: libraryEntries.mangaId })
    .from(libraryEntries)
    .where(eq(libraryEntries.id, entryId))
    .get();
  const categoryIds = entry === undefined ? [] : [...membershipCategoryIds(db, entryId)];
  withTransaction(db, (tx) => {
    tx.delete(libraryCategoryMemberships)
      .where(eq(libraryCategoryMemberships.libraryEntryId, entryId))
      .run();
    tx.delete(libraryEntries).where(eq(libraryEntries.id, entryId)).run();
    if (entry !== undefined) {
      enqueueRecordDelete(tx, 'library_entries', entry.mangaId);
      for (const categoryId of categoryIds) {
        enqueueRecordDelete(
          tx,
          'library_category_memberships',
          categoryMembershipKey(entry.mangaId, categoryId),
        );
      }
    }
  });
}

/** What Undo hands back: the removed entry as it was read before the delete. */
export type LibraryEntrySnapshot = Omit<LibraryEntry, 'updatedAt'>;

/**
 * Puts a removed entry back with its favorite, status, progress, source, notes, date added and
 * categories (a category deleted meanwhile is left out). Refuses when the title is already saved.
 * One transaction, sync outbox included: a failure leaves no half-restored entry to keep or sync.
 */
export async function restoreLibraryEntry(
  db: AppDrizzleDb,
  entry: LibraryEntrySnapshot,
): Promise<AppResult<LibraryEntryId>> {
  const now = new Date().toISOString();
  return withTransaction(db, (tx): AppResult<LibraryEntryId> => {
    const refused = refuseNewEntry(tx, entry.mangaId);
    if (refused !== undefined) return refused;
    tx.insert(libraryEntries)
      .values({
        id: entry.id,
        mangaId: entry.mangaId,
        favorite: entry.favorite,
        status: entry.status,
        unreadCount: entry.unreadCount,
        lastReadChapterId: entry.lastReadChapterId ?? null,
        activeProviderMappingId: entry.activeProviderMappingId ?? null,
        progressPercent: entry.progressPercent ?? null,
        notes: entry.notes ?? null,
        addedAt: entry.addedAt ?? now,
        updatedAt: now,
      })
      .run();
    readIdChunks(entry.categoryIds, (chunk) => {
      const kept = tx
        .select({ categoryId: categories.id })
        .from(categories)
        .where(inArray(categories.id, chunk))
        .all();
      if (kept.length > 0) {
        tx.insert(libraryCategoryMemberships)
          .values(kept.map(({ categoryId }) => ({ libraryEntryId: entry.id, categoryId })))
          .run();
      }
      return [];
    });
    enqueueEntryWithMemberships(tx, entry.mangaId, entry.id, []);
    return ok(entry.id);
  });
}

export async function setLibraryEntryFavorite(
  db: AppDrizzleDb,
  entryId: LibraryEntryId,
  favorite: boolean,
): Promise<AppResult<void>> {
  const entry = db
    .select({ id: libraryEntries.id, mangaId: libraryEntries.mangaId })
    .from(libraryEntries)
    .where(eq(libraryEntries.id, entryId))
    .get();
  if (entry === undefined) {
    return err(
      createAppError({ code: 'db.library.entry_missing', message: 'Library entry not found.' }),
    );
  }

  withTransaction(db, (tx) => {
    tx.update(libraryEntries)
      .set({ favorite, updatedAt: new Date().toISOString() })
      .where(eq(libraryEntries.id, entryId))
      .run();
    enqueueLibraryEntryRow(tx, entry.mangaId);
  });

  return ok(undefined);
}

export async function setLibraryEntryCategories(
  db: AppDrizzleDb,
  entryId: LibraryEntryId,
  categoryIds: readonly CategoryId[],
): Promise<AppResult<void>> {
  const entry = db
    .select({ id: libraryEntries.id, mangaId: libraryEntries.mangaId })
    .from(libraryEntries)
    .where(eq(libraryEntries.id, entryId))
    .get();
  if (entry === undefined) {
    return err(
      createAppError({ code: 'db.library.entry_missing', message: 'Library entry not found.' }),
    );
  }

  if (categoryIds.length > 0) {
    const found = readIdChunks(categoryIds, (chunk) =>
      db.select({ id: categories.id }).from(categories).where(inArray(categories.id, chunk)).all(),
    );
    if (found.length !== categoryIds.length) {
      return err(
        createAppError({
          code: 'db.library.category_missing',
          message: 'One or more categories do not exist.',
        }),
      );
    }
  }

  const removed = [...membershipCategoryIds(db, entryId)];
  withTransaction(db, (tx) => {
    tx.delete(libraryCategoryMemberships)
      .where(eq(libraryCategoryMemberships.libraryEntryId, entryId))
      .run();
    if (categoryIds.length > 0) {
      readIdChunks(categoryIds, (chunk) => {
        tx.insert(libraryCategoryMemberships)
          .values(chunk.map((categoryId) => ({ libraryEntryId: entryId, categoryId })))
          .run();
        return [];
      });
    }
    tx.update(libraryEntries)
      .set({ updatedAt: new Date().toISOString() })
      .where(eq(libraryEntries.id, entryId))
      .run();
    enqueueEntryWithMemberships(tx, entry.mangaId, entryId, removed);
  });
  return ok(undefined);
}

export async function setLibraryEntryActiveProviderMapping(
  db: AppDrizzleDb,
  entryId: LibraryEntryId,
  mappingId: ProviderMappingId | undefined,
): Promise<AppResult<void>> {
  const entry = db.select().from(libraryEntries).where(eq(libraryEntries.id, entryId)).get();
  if (entry === undefined) {
    return err(
      createAppError({ code: 'db.library.entry_missing', message: 'Library entry not found.' }),
    );
  }

  if (mappingId !== undefined) {
    const mapping = db
      .select({ mangaId: mangaProviderMappings.mangaId })
      .from(mangaProviderMappings)
      .where(eq(mangaProviderMappings.id, mappingId))
      .get();
    if (mapping === undefined) {
      return err(
        createAppError({
          code: 'db.library.mapping_not_found',
          message: 'Provider mapping not found.',
        }),
      );
    }
    if (mapping.mangaId !== entry.mangaId) {
      return err(
        createAppError({
          code: 'db.library.mapping_wrong_manga',
          message: 'Provider mapping does not belong to this manga.',
        }),
      );
    }
  }

  // The mapping switch and its outbox row commit together, so an aborted enqueue cannot
  // leave the entry pointing at a different provider without a change to sync.
  withTransaction(db, (tx) => {
    tx.update(libraryEntries)
      .set({
        activeProviderMappingId: mappingId,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(libraryEntries.id, entryId))
      .run();
    enqueueLibraryEntryRow(tx, entry.mangaId);
  });

  // The unread sort reads the stored count. A mapping switch changes which chapters the
  // count covers, so leaving the old value would rank the title by another provider's
  // chapters (a row among "9 unread" that shows "2"). The recount needs the chapters and
  // read states first (a synchronous SQLite transaction cannot await that read), so it is
  // computed here and the count write and its outbox row commit in one transaction: the
  // queued payload always carries the count that was stored.
  const refreshed = db.select().from(libraryEntries).where(eq(libraryEntries.id, entryId)).get();
  if (refreshed !== undefined) {
    await recomputeLibraryUnreadCounts(db, [mapLibraryEntry(refreshed, [])], (tx) => {
      enqueueLibraryEntryRow(tx, entry.mangaId);
    });
  }

  return ok(undefined);
}

function normalizeCategoryName(name: string): string {
  return name.trim().replace(/\s+/g, ' ');
}

function categoryNameConflict(db: AppDrizzleDb, name: string, exemptId?: CategoryId): boolean {
  const key = name.toLowerCase();
  return db
    .select({ id: categories.id, name: categories.name })
    .from(categories)
    .all()
    .some((row) => row.id !== exemptId && row.name.trim().toLowerCase() === key);
}

function categoryNameError(db: AppDrizzleDb, name: string, exemptId?: CategoryId) {
  if (name.length === 0) {
    return createAppError({
      code: 'db.library.category_name_empty',
      message: 'Category name cannot be empty.',
    });
  }
  if (categoryNameConflict(db, name, exemptId)) {
    return createAppError({
      code: 'db.library.category_name_duplicate',
      message: 'A category with this name already exists.',
    });
  }
  return undefined;
}

export async function createLibraryCategory(
  db: AppDrizzleDb,
  input: { readonly name: string; readonly color?: string },
): Promise<AppResult<CategoryId>> {
  const name = normalizeCategoryName(input.name);
  const nameError = categoryNameError(db, name);
  if (nameError !== undefined) return err(nameError);

  const rows = db.select({ sortIndex: categories.sortIndex }).from(categories).all();
  const nextIndex = rows.reduce((max, row) => Math.max(max, row.sortIndex ?? -1), -1) + 1;
  const id = toCategoryId(newId());
  const now = new Date().toISOString();
  withTransaction(db, (tx) => {
    tx.insert(categories)
      .values({
        id,
        name,
        ...(input.color !== undefined && input.color.trim().length > 0
          ? { color: input.color.trim() }
          : {}),
        pinned: false,
        sortIndex: nextIndex,
        createdAt: now,
        updatedAt: now,
      })
      .run();
    enqueueCategoryRow(tx, id);
  });
  return ok(id);
}

export async function updateLibraryCategory(
  db: AppDrizzleDb,
  id: CategoryId,
  input: { readonly name: string; readonly color?: string },
): Promise<AppResult<void>> {
  const existing = db
    .select({ id: categories.id })
    .from(categories)
    .where(eq(categories.id, id))
    .get();
  if (existing === undefined) {
    return err(
      createAppError({ code: 'db.library.category_missing', message: 'Category not found.' }),
    );
  }

  const name = normalizeCategoryName(input.name);
  const nameError = categoryNameError(db, name, id);
  if (nameError !== undefined) return err(nameError);

  withTransaction(db, (tx) => {
    tx.update(categories)
      .set({
        name,
        color:
          input.color !== undefined && input.color.trim().length > 0 ? input.color.trim() : null,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(categories.id, id))
      .run();
    enqueueCategoryRow(tx, id);
  });
  return ok(undefined);
}

export async function deleteLibraryCategory(
  db: AppDrizzleDb,
  id: CategoryId,
): Promise<AppResult<void>> {
  const existing = db
    .select({ id: categories.id })
    .from(categories)
    .where(eq(categories.id, id))
    .get();
  if (existing === undefined) {
    return err(
      createAppError({ code: 'db.library.category_missing', message: 'Category not found.' }),
    );
  }

  // Memberships cascade; the titles themselves stay in the library.
  withTransaction(db, (tx) => {
    tx.delete(categories).where(eq(categories.id, id)).run();
    enqueueRecordDelete(tx, 'categories', id);
  });
  return ok(undefined);
}

export async function setLibraryCategoryPinned(
  db: AppDrizzleDb,
  id: CategoryId,
  pinned: boolean,
): Promise<AppResult<void>> {
  const existing = db
    .select({ id: categories.id })
    .from(categories)
    .where(eq(categories.id, id))
    .get();
  if (existing === undefined) {
    return err(
      createAppError({ code: 'db.library.category_missing', message: 'Category not found.' }),
    );
  }

  withTransaction(db, (tx) => {
    tx.update(categories)
      .set({ pinned, updatedAt: new Date().toISOString() })
      .where(eq(categories.id, id))
      .run();
    enqueueCategoryRow(tx, id);
  });
  return ok(undefined);
}

export async function reorderLibraryCategories(
  db: AppDrizzleDb,
  categoryIds: readonly CategoryId[],
): Promise<AppResult<void>> {
  const existingIds = db
    .select({ id: categories.id })
    .from(categories)
    .all()
    .map((row) => row.id);
  const given = new Set(categoryIds);
  if (given.size !== categoryIds.length || given.size !== existingIds.length) {
    return err(
      createAppError({
        code: 'db.library.category_order_invalid',
        message: 'The category order must contain every category exactly once.',
      }),
    );
  }

  const now = new Date().toISOString();
  withTransaction(db, (tx) => {
    for (const [index, id] of categoryIds.entries()) {
      tx.update(categories)
        .set({ sortIndex: index, updatedAt: now })
        .where(eq(categories.id, id))
        .run();
      enqueueCategoryRow(tx, id);
    }
  });
  return ok(undefined);
}

function validateEntryIds(db: AppDrizzleDb, entryIds: readonly LibraryEntryId[]): boolean {
  const found = new Set(
    readIdChunks(entryIds, (chunk) =>
      db
        .select({ id: libraryEntries.id })
        .from(libraryEntries)
        .where(inArray(libraryEntries.id, chunk))
        .all(),
    ).map((row) => row.id),
  );
  return entryIds.every((id) => found.has(id));
}

function chunkIds<T extends string>(ids: readonly T[], size = 500): T[][] {
  const unique = [...new Set(ids)];
  const chunks: T[][] = [];
  for (let offset = 0; offset < unique.length; offset += size) {
    chunks.push(unique.slice(offset, offset + size));
  }
  return chunks;
}

function validateCategoryIds(db: AppDrizzleDb, categoryIds: readonly CategoryId[]): boolean {
  const found = new Set(
    readIdChunks(categoryIds, (chunk) =>
      db.select({ id: categories.id }).from(categories).where(inArray(categories.id, chunk)).all(),
    ).map((row) => row.id),
  );
  return categoryIds.every((id) => found.has(id));
}

export async function addLibraryEntriesToCategories(
  db: AppDrizzleDb,
  entryIds: readonly LibraryEntryId[],
  categoryIds: readonly CategoryId[],
): Promise<AppResult<void>> {
  if (assignmentIdsInvalid(db, entryIds, categoryIds)) {
    return err(
      createAppError({
        code: 'db.library.category_assignment_invalid',
        message: 'The selected titles or categories no longer exist.',
      }),
    );
  }
  const now = new Date().toISOString();
  const mangaIds = entryMangaIdMap(db, entryIds);
  withTransaction(db, (tx) => {
    for (const entryChunk of chunkIds(entryIds)) {
      for (const categoryChunk of chunkIds(categoryIds)) {
        tx.insert(libraryCategoryMemberships)
          .values(
            entryChunk.flatMap((libraryEntryId) =>
              categoryChunk.map((categoryId) => ({ libraryEntryId, categoryId })),
            ),
          )
          .onConflictDoNothing()
          .run();
      }
    }
    for (const entryChunk of chunkIds(entryIds)) {
      tx.update(libraryEntries)
        .set({ updatedAt: now })
        .where(inArray(libraryEntries.id, entryChunk))
        .run();
    }
    for (const entryId of entryIds) {
      const mangaId = mangaIds.get(entryId);
      if (mangaId !== undefined) enqueueEntryWithMemberships(tx, mangaId, entryId, []);
    }
  });
  return ok(undefined);
}

export async function removeLibraryEntriesFromCategories(
  db: AppDrizzleDb,
  entryIds: readonly LibraryEntryId[],
  categoryIds: readonly CategoryId[],
): Promise<AppResult<void>> {
  if (assignmentIdsInvalid(db, entryIds, categoryIds)) {
    return err(
      createAppError({
        code: 'db.library.category_assignment_invalid',
        message: 'The selected titles or categories no longer exist.',
      }),
    );
  }
  const now = new Date().toISOString();
  const mangaIds = entryMangaIdMap(db, entryIds);
  withTransaction(db, (tx) => {
    for (const entryChunk of chunkIds(entryIds)) {
      for (const categoryChunk of chunkIds(categoryIds)) {
        tx.delete(libraryCategoryMemberships)
          .where(
            and(
              inArray(libraryCategoryMemberships.libraryEntryId, entryChunk),
              inArray(libraryCategoryMemberships.categoryId, categoryChunk),
            ),
          )
          .run();
      }
      tx.update(libraryEntries)
        .set({ updatedAt: now })
        .where(inArray(libraryEntries.id, entryChunk))
        .run();
    }
    for (const entryId of entryIds) {
      const mangaId = mangaIds.get(entryId);
      if (mangaId !== undefined) {
        enqueueEntryWithMemberships(tx, mangaId, entryId, [...categoryIds]);
      }
    }
  });
  return ok(undefined);
}

function assignmentIdsInvalid(
  db: AppDrizzleDb,
  entryIds: readonly LibraryEntryId[],
  categoryIds: readonly CategoryId[],
): boolean {
  return !validateEntryIds(db, entryIds) || !validateCategoryIds(db, categoryIds);
}

export async function setLibraryEntriesStatus(
  db: AppDrizzleDb,
  entryIds: readonly LibraryEntryId[],
  status: LibraryStatus,
): Promise<AppResult<void>> {
  if (!validateEntryIds(db, entryIds)) {
    return err(
      createAppError({ code: 'db.library.entry_missing', message: 'Library entry not found.' }),
    );
  }
  const now = new Date().toISOString();
  const mangaIds = entryMangaIdMap(db, entryIds);
  withTransaction(db, (tx) => {
    for (const chunk of chunkIds(entryIds)) {
      tx.update(libraryEntries)
        .set({ status, updatedAt: now })
        .where(inArray(libraryEntries.id, chunk))
        .run();
    }
    for (const entryId of entryIds) {
      const mangaId = mangaIds.get(entryId);
      if (mangaId !== undefined) enqueueLibraryEntryRow(tx, mangaId);
    }
  });
  return ok(undefined);
}

export async function setLibraryEntriesFavorite(
  db: AppDrizzleDb,
  entryIds: readonly LibraryEntryId[],
  favorite: boolean,
): Promise<AppResult<void>> {
  if (!validateEntryIds(db, entryIds)) {
    return err(
      createAppError({ code: 'db.library.entry_missing', message: 'Library entry not found.' }),
    );
  }
  const now = new Date().toISOString();
  const mangaIds = entryMangaIdMap(db, entryIds);
  withTransaction(db, (tx) => {
    for (const chunk of chunkIds(entryIds)) {
      tx.update(libraryEntries)
        .set({ favorite, updatedAt: now })
        .where(inArray(libraryEntries.id, chunk))
        .run();
    }
    for (const entryId of entryIds) {
      const mangaId = mangaIds.get(entryId);
      if (mangaId !== undefined) enqueueLibraryEntryRow(tx, mangaId);
    }
  });
  return ok(undefined);
}

export async function getLibraryEntry(
  db: AppDrizzleDb,
  entryId: LibraryEntryId,
): Promise<LibraryEntry | undefined> {
  const row = db.select().from(libraryEntries).where(eq(libraryEntries.id, entryId)).get();
  if (row === undefined) return undefined;
  return toLibraryEntry(db, row);
}

export async function getLibraryEntryForManga(
  db: AppDrizzleDb,
  mangaId: MangaId,
): Promise<LibraryEntry | undefined> {
  const row = db.select().from(libraryEntries).where(eq(libraryEntries.mangaId, mangaId)).get();
  if (row === undefined) return undefined;
  return toLibraryEntry(db, row);
}

export async function updateLibraryEntryReadingProgress(
  db: AppDrizzleDb,
  input: {
    readonly mangaId: MangaId;
    readonly chapterId: ChapterId;
    readonly progressPercent: number;
    /**
     * Event timestamp of the progress write. Resume metadata is ordered by it,
     * so a wall-clock `now` would let a stale event overwrite newer metadata.
     */
    readonly updatedAt?: string;
  },
): Promise<void> {
  const now = input.updatedAt ?? new Date().toISOString();
  withTransaction(db, (tx) => {
    tx.update(libraryEntries)
      .set({
        lastReadChapterId: input.chapterId,
        progressPercent: input.progressPercent,
        updatedAt: now,
      })
      // Same atomic ordering as chapter read state: a stale event cannot move
      // "continue reading" backwards across tabs.
      .where(
        sql`${libraryEntries.mangaId} = ${input.mangaId} AND (
          ${libraryEntries.lastReadChapterId} IS NULL
          OR ${libraryEntries.lastReadChapterId} = ''
          OR ${libraryEntries.updatedAt} IS NULL
          OR ${libraryEntries.updatedAt} = ''
          OR ${libraryEntries.updatedAt} < ${now}
          OR (
            ${libraryEntries.updatedAt} = ${now}
            AND COALESCE(${libraryEntries.progressPercent}, -1) < ${input.progressPercent}
          )
        )`,
      )
      .run();
    enqueueLibraryEntryRow(tx, input.mangaId);
  });
}
