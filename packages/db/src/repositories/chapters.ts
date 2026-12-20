import { and, asc, eq, gt, inArray, isNull, like, ne, notInArray, or, type SQL } from 'drizzle-orm';
import type { AppResult } from '@app/shared';
import {
  createAppError,
  err,
  normalizeChapterLanguage,
  normalizeContentLanguages,
  ok,
  parseLocatorExpiresAt,
  toChapterId,
  toChapterPageId,
  toMangaId,
  toProviderId,
  toProviderMappingId,
  UNKNOWN_LANGUAGE_TAG,
  type Chapter,
  type ChapterPage,
  type ChapterId,
  type ChapterPageId,
  type MangaId,
  type ProviderMappingId,
} from '@app/shared';
import type { AppDrizzleDb } from '../adapter.js';
import { readIdChunks } from '../read-id-chunks.js';
import { chapterPages, chapters, mangaProviderMappings } from '../schema.js';
import { withTransaction } from '../transactions.js';

function newId(): string {
  return crypto.randomUUID();
}

export interface ChapterMetadataInput {
  readonly chapterId?: ChapterId;
  readonly mangaId: MangaId;
  readonly providerMappingId: ProviderMappingId;
  readonly providerId?: string;
  readonly providerChapterId?: string;
  /** Stable provider release identity; defaults to `providerChapterId`. */
  readonly releaseId?: string;
  /** Canonical content language; `und` when unknown. */
  readonly language?: string;
  readonly title: string;
  readonly index: number;
  readonly volume?: string;
  readonly publishedAt?: string;
}

function cleanReleaseId(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed.length === 0 ? undefined : trimmed;
}

interface StoredChapterKey {
  readonly id: string;
  readonly releaseId: string | null;
  readonly providerChapterId: string | null;
}

function chapterKeyByRelease(
  db: AppDrizzleDb,
  providerMappingId: ProviderMappingId,
  releaseId: string,
): StoredChapterKey | undefined {
  return db
    .select({
      id: chapters.id,
      releaseId: chapters.releaseId,
      providerChapterId: chapters.providerChapterId,
    })
    .from(chapters)
    .where(
      and(eq(chapters.providerMappingId, providerMappingId), eq(chapters.releaseId, releaseId)),
    )
    .get();
}

async function updateChapterRow(
  db: AppDrizzleDb,
  existing: StoredChapterKey,
  input: ChapterMetadataInput,
  releaseId: string | undefined,
  language: string,
  now: string,
): Promise<AppResult<{ readonly chapterId: ChapterId; readonly created: boolean }>> {
  // A resolved release is never retargeted to another one: that would let a new
  // remote id take over an existing row's progress.
  if (releaseId !== undefined && existing.releaseId !== null && existing.releaseId !== releaseId) {
    return err(
      createAppError({
        code: 'db.chapters.release_conflict',
        message: 'That local chapter already belongs to a different provider release.',
      }),
    );
  }
  await db
    .update(chapters)
    .set({
      title: input.title,
      chapterIndex: input.index,
      ...(input.providerId !== undefined ? { providerId: input.providerId } : {}),
      ...(input.providerChapterId !== undefined
        ? { providerChapterId: input.providerChapterId }
        : {}),
      ...(releaseId !== undefined && existing.releaseId === null ? { releaseId } : {}),
      language,
      volume: input.volume,
      publishedAt: input.publishedAt,
      updatedAt: now,
    })
    .where(eq(chapters.id, existing.id));
  return ok({ chapterId: toChapterId(existing.id), created: false });
}

/**
 * Inserts or updates one chapter row without touching its pages. Identity is the
 * stable release (S8), never the display number alone:
 *
 * 1. a matching `(mapping, release id)` keeps the existing local id;
 * 2. an explicit app id matches that row and never retargets its release;
 * 3. exactly one unresolved row under the mapping whose raw provider id equals the
 *    release (or the input's raw id) adopts it, as 0013's backfill would have;
 * 4. a release with exactly one unresolved legacy row at the same number adopts
 *    it, so an old profile keeps its progress;
 * 5. an input with no release identity falls back to the one row at that number,
 *    and refuses to guess between several.
 */
export async function upsertChapterMetadata(
  db: AppDrizzleDb,
  input: ChapterMetadataInput,
): Promise<AppResult<{ readonly chapterId: ChapterId; readonly created: boolean }>> {
  const mapping = db
    .select({ id: mangaProviderMappings.id, mangaId: mangaProviderMappings.mangaId })
    .from(mangaProviderMappings)
    .where(eq(mangaProviderMappings.id, input.providerMappingId))
    .get();
  if (mapping === undefined) {
    return err(
      createAppError({
        code: 'db.chapters.mapping_missing',
        message: 'Provider mapping not found.',
      }),
    );
  }
  if (mapping.mangaId !== input.mangaId) {
    return err(
      createAppError({
        code: 'db.chapters.mapping_wrong_manga',
        message: 'Provider mapping does not belong to this manga.',
      }),
    );
  }

  const releaseId = cleanReleaseId(input.releaseId ?? input.providerChapterId);
  const language = normalizeChapterLanguage(input.language);
  const now = new Date().toISOString();

  if (releaseId !== undefined) {
    const byRelease = chapterKeyByRelease(db, input.providerMappingId, releaseId);
    if (byRelease !== undefined) {
      return updateChapterRow(db, byRelease, input, releaseId, language, now);
    }
  }

  const explicit =
    input.chapterId === undefined
      ? undefined
      : db
          .select({
            id: chapters.id,
            releaseId: chapters.releaseId,
            providerChapterId: chapters.providerChapterId,
          })
          .from(chapters)
          .where(eq(chapters.id, input.chapterId))
          .get();
  if (explicit !== undefined) {
    return updateChapterRow(db, explicit, input, releaseId, language, now);
  }

  if (releaseId !== undefined) {
    // 0013's backfill rule, applied to rows written after it ran: a pre-S8 binary (after a
    // rollback) or a restored v4 backup leaves `release_id` NULL beside the raw id it had.
    const rawIds = [
      ...new Set(
        [releaseId, cleanReleaseId(input.providerChapterId)].filter((id) => id !== undefined),
      ),
    ];
    const byRawId = db
      .select({
        id: chapters.id,
        releaseId: chapters.releaseId,
        providerChapterId: chapters.providerChapterId,
      })
      .from(chapters)
      .where(
        and(
          eq(chapters.providerMappingId, input.providerMappingId),
          isNull(chapters.releaseId),
          inArray(chapters.providerChapterId, rawIds),
        ),
      )
      .all();
    const onlyRaw = byRawId[0];
    if (byRawId.length === 1 && onlyRaw !== undefined) {
      return updateChapterRow(db, onlyRaw, input, releaseId, language, now);
    }

    const unresolved = db
      .select({
        id: chapters.id,
        releaseId: chapters.releaseId,
        providerChapterId: chapters.providerChapterId,
      })
      .from(chapters)
      .where(
        and(
          eq(chapters.providerMappingId, input.providerMappingId),
          eq(chapters.chapterIndex, input.index),
          isNull(chapters.releaseId),
          or(isNull(chapters.providerChapterId), eq(chapters.providerChapterId, '')),
        ),
      )
      .all();
    const only = unresolved[0];
    if (unresolved.length === 1 && only !== undefined) {
      return updateChapterRow(db, only, input, releaseId, language, now);
    }
  }

  if (releaseId === undefined) {
    const atIndex = db
      .select({
        id: chapters.id,
        releaseId: chapters.releaseId,
        providerChapterId: chapters.providerChapterId,
      })
      .from(chapters)
      .where(
        and(
          eq(chapters.providerMappingId, input.providerMappingId),
          eq(chapters.chapterIndex, input.index),
        ),
      )
      .all();
    const only = atIndex[0];
    if (atIndex.length === 1 && only !== undefined) {
      return updateChapterRow(db, only, input, undefined, language, now);
    }
    if (atIndex.length > 1) {
      return err(
        createAppError({
          code: 'db.chapters.ambiguous_index',
          message:
            'More than one release shares that chapter number; a stable release id is required.',
        }),
      );
    }
  }

  const chapterId = input.chapterId ?? toChapterId(newId());
  await db.insert(chapters).values({
    id: chapterId,
    mangaId: input.mangaId,
    providerMappingId: input.providerMappingId,
    providerId: input.providerId,
    providerChapterId: input.providerChapterId,
    releaseId,
    language,
    title: input.title,
    chapterIndex: input.index,
    volume: input.volume,
    publishedAt: input.publishedAt,
    createdAt: now,
    updatedAt: now,
  });
  return ok({ chapterId, created: true });
}

export async function upsertChapterWithPages(
  db: AppDrizzleDb,
  input: ChapterMetadataInput & { readonly pages: readonly ChapterPage[] },
): Promise<AppResult<ChapterId>> {
  const metadata = await upsertChapterMetadata(db, input);
  if (!metadata.ok) return err(metadata.error);
  const resolvedId = metadata.value.chapterId;

  await db.delete(chapterPages).where(eq(chapterPages.chapterId, resolvedId));
  if (input.pages.length > 0) {
    await db.insert(chapterPages).values(
      input.pages.map((p) => ({
        id: p.id,
        chapterId: resolvedId,
        pageIndex: p.index,
        imageUrl: p.image.url,
        imageReferer: p.image.referer ?? null,
        locatorExpiresAt: p.image.locatorExpiresAt,
        width: p.image.width,
        height: p.image.height,
        bytes: p.image.bytes,
        mimeType: p.image.mimeType,
        loadFailed: p.loadFailed,
        retryCount: p.retryCount,
        lastErrorCode: p.lastErrorCode,
      })),
    );
  }

  return ok(resolvedId);
}

export interface ChapterPageDimensions {
  readonly pageIndex: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Records decoded page shapes, so Auto mode reads a long strip before paint on
 * the next open (spec R6). Only `width`/`height` change, and only on rows that
 * differ; an index the chapter does not have is ignored. Returns how many rows
 * changed.
 */
export async function updateChapterPageDimensions(
  db: AppDrizzleDb,
  chapterId: ChapterId,
  dimensions: readonly ChapterPageDimensions[],
): Promise<AppResult<number>> {
  const invalid = dimensions.some(
    (entry) =>
      !Number.isInteger(entry.pageIndex) ||
      entry.pageIndex < 0 ||
      !Number.isInteger(entry.width) ||
      entry.width <= 0 ||
      !Number.isInteger(entry.height) ||
      entry.height <= 0,
  );
  if (invalid) {
    return err(
      createAppError({
        code: 'db.chapters.invalid_page_dimensions',
        message: 'Page dimensions must be positive integers.',
      }),
    );
  }
  if (dimensions.length === 0) return ok(0);
  return ok(
    withTransaction(db, (tx) => {
      let changed = 0;
      for (const entry of dimensions) {
        const rows = tx
          .update(chapterPages)
          .set({ width: entry.width, height: entry.height })
          .where(
            and(
              eq(chapterPages.chapterId, chapterId),
              eq(chapterPages.pageIndex, entry.pageIndex),
              or(
                isNull(chapterPages.width),
                isNull(chapterPages.height),
                ne(chapterPages.width, entry.width),
                ne(chapterPages.height, entry.height),
              ),
            ),
          )
          .returning({ id: chapterPages.id })
          .all();
        changed += rows.length;
      }
      return changed;
    }),
  );
}

export interface ChapterHeader {
  readonly id: ChapterId;
  readonly index: number;
  readonly title: string;
  readonly publishedAt?: string;
  readonly releaseId?: string;
  readonly language?: string;
}

/** Chapter identity and metadata for one provider mapping, used to diff update checks. */
export async function listChapterHeadersForMapping(
  db: AppDrizzleDb,
  providerMappingId: ProviderMappingId,
): Promise<ChapterHeader[]> {
  return db
    .select({
      id: chapters.id,
      index: chapters.chapterIndex,
      title: chapters.title,
      publishedAt: chapters.publishedAt,
      releaseId: chapters.releaseId,
      language: chapters.language,
    })
    .from(chapters)
    .where(eq(chapters.providerMappingId, providerMappingId))
    .all()
    .map((row) => ({
      id: toChapterId(row.id),
      index: row.index,
      title: row.title,
      language: row.language,
      ...(row.releaseId !== null && row.releaseId !== '' ? { releaseId: row.releaseId } : {}),
      ...(row.publishedAt !== null && row.publishedAt !== undefined && row.publishedAt !== ''
        ? { publishedAt: row.publishedAt }
        : {}),
    }));
}

export async function getChapter(
  db: AppDrizzleDb,
  chapterId: ChapterId,
): Promise<Chapter | undefined> {
  const row = db.select().from(chapters).where(eq(chapters.id, chapterId)).get();
  if (row === undefined) return undefined;

  const pages = db.select().from(chapterPages).where(eq(chapterPages.chapterId, chapterId)).all();
  const sorted = [...pages].sort((a, b) => a.pageIndex - b.pageIndex);

  const chapterPagesOut: ChapterPage[] = sorted.map((p) => ({
    id: toChapterPageId(p.id),
    index: p.pageIndex,
    image: {
      url: p.imageUrl,
      ...(p.imageReferer !== null && p.imageReferer !== undefined && p.imageReferer !== ''
        ? { referer: p.imageReferer }
        : {}),
      ...(p.locatorExpiresAt !== null &&
      p.locatorExpiresAt !== undefined &&
      p.locatorExpiresAt !== ''
        ? { locatorExpiresAt: p.locatorExpiresAt }
        : {}),
      ...(p.width !== null && p.width !== undefined ? { width: p.width } : {}),
      ...(p.height !== null && p.height !== undefined ? { height: p.height } : {}),
      ...(p.bytes !== null && p.bytes !== undefined ? { bytes: p.bytes } : {}),
      ...(p.mimeType !== null && p.mimeType !== undefined && p.mimeType !== ''
        ? { mimeType: p.mimeType }
        : {}),
    },
    ...(p.loadFailed !== null && p.loadFailed !== undefined ? { loadFailed: p.loadFailed } : {}),
    ...(p.retryCount !== null && p.retryCount !== undefined ? { retryCount: p.retryCount } : {}),
    ...(p.lastErrorCode !== null && p.lastErrorCode !== undefined && p.lastErrorCode !== ''
      ? { lastErrorCode: p.lastErrorCode }
      : {}),
  }));

  const chapter: Chapter = {
    id: toChapterId(row.id),
    mangaId: toMangaId(row.mangaId),
    providerMappingId: toProviderMappingId(row.providerMappingId),
    language: row.language,
    title: row.title,
    index: row.chapterIndex,
    pages: chapterPagesOut,
    ...(row.providerId !== null && row.providerId !== undefined && row.providerId !== ''
      ? { providerId: toProviderId(row.providerId) }
      : {}),
    ...(row.providerChapterId !== null &&
    row.providerChapterId !== undefined &&
    row.providerChapterId !== ''
      ? { providerChapterId: row.providerChapterId }
      : {}),
    ...(row.releaseId !== null && row.releaseId !== undefined && row.releaseId !== ''
      ? { releaseId: row.releaseId }
      : {}),
    ...(row.volume !== null && row.volume !== undefined && row.volume !== ''
      ? { volume: row.volume }
      : {}),
    ...(row.publishedAt !== null && row.publishedAt !== undefined && row.publishedAt !== ''
      ? { publishedAt: row.publishedAt }
      : {}),
    ...(row.createdAt !== null && row.createdAt !== undefined && row.createdAt !== ''
      ? { createdAt: row.createdAt }
      : {}),
    ...(row.updatedAt !== null && row.updatedAt !== undefined && row.updatedAt !== ''
      ? { updatedAt: row.updatedAt }
      : {}),
  };

  return chapter;
}

export async function listChaptersForManga(db: AppDrizzleDb, mangaId: MangaId): Promise<Chapter[]> {
  const rows = db.select().from(chapters).where(eq(chapters.mangaId, mangaId)).all();
  const sorted = [...rows].sort((a, b) => a.chapterIndex - b.chapterIndex);
  const loaded = await Promise.all(sorted.map((row) => getChapter(db, toChapterId(row.id))));
  return loaded.filter((c): c is Chapter => c !== undefined);
}

/**
 * The mapping a chapter was stored under. Page hydration must write back to that
 * mapping, not the manga's current default: after a provider migration the two
 * differ, and using the default re-inserts the same chapter id under another
 * mapping and trips the primary key.
 */
export async function getChapterProviderMappingId(
  db: AppDrizzleDb,
  chapterId: ChapterId,
): Promise<ProviderMappingId | undefined> {
  const row = db
    .select({ providerMappingId: chapters.providerMappingId })
    .from(chapters)
    .where(eq(chapters.id, chapterId))
    .get();
  return row === undefined ? undefined : toProviderMappingId(row.providerMappingId);
}

export interface ChapterPageLocator {
  readonly pageId: ChapterPageId;
  readonly pageIndex: number;
  readonly url: string;
  /**
   * Host-derived Referer for this page's image-byte fetch, set only when the
   * provider pages operation declared `imageReferer: 'origin'`.
   */
  readonly referer?: string;
  readonly locatorExpiresAt?: string;
}

/** Reads one page's persisted volatile locator and its optional typed expiry. */
export async function getChapterPageLocator(
  db: AppDrizzleDb,
  chapterId: ChapterId,
  pageIndex: number,
): Promise<ChapterPageLocator | undefined> {
  if (!Number.isInteger(pageIndex) || pageIndex < 0) return undefined;
  const row = db
    .select({
      id: chapterPages.id,
      pageIndex: chapterPages.pageIndex,
      imageUrl: chapterPages.imageUrl,
      imageReferer: chapterPages.imageReferer,
      locatorExpiresAt: chapterPages.locatorExpiresAt,
    })
    .from(chapterPages)
    .where(and(eq(chapterPages.chapterId, chapterId), eq(chapterPages.pageIndex, pageIndex)))
    .get();
  if (row === undefined) return undefined;
  return {
    pageId: toChapterPageId(row.id),
    pageIndex: row.pageIndex,
    url: row.imageUrl,
    ...(row.imageReferer !== null && row.imageReferer !== undefined && row.imageReferer !== ''
      ? { referer: row.imageReferer }
      : {}),
    ...(row.locatorExpiresAt !== null &&
    row.locatorExpiresAt !== undefined &&
    row.locatorExpiresAt !== ''
      ? { locatorExpiresAt: row.locatorExpiresAt }
      : {}),
  };
}

export interface ChapterPageLocatorReplacement {
  readonly pageIndex: number;
  /** Deterministic page id (release identity + index) used only when inserting a new row. */
  readonly pageId: ChapterPageId;
  readonly url: string;
  /**
   * Host-derived Referer for this page's image-byte fetch, set only when the
   * provider pages operation declared `imageReferer: 'origin'`.
   */
  readonly referer?: string;
  readonly locatorExpiresAt?: string;
}

/**
 * Replaces a chapter's volatile page locators keyed by stable page identity
 * (`(chapter_id, page_index)`; the chapter carries the S8 stable release id).
 * Existing rows keep their deterministic id and recorded dimensions/metadata;
 * stale page rows not in the refreshed page list are removed so no orphan
 * locator remains. Runs in one transaction.
 */
export async function replaceChapterPageLocators(
  db: AppDrizzleDb,
  chapterId: ChapterId,
  pages: readonly ChapterPageLocatorReplacement[],
): Promise<AppResult<number>> {
  const chapter = db
    .select({ id: chapters.id })
    .from(chapters)
    .where(eq(chapters.id, chapterId))
    .get();
  if (chapter === undefined) {
    return err(
      createAppError({
        code: 'db.chapters.missing',
        message: 'Chapter not found.',
      }),
    );
  }

  const seen = new Set<number>();
  const normalized: ChapterPageLocatorReplacement[] = [];
  for (const page of pages) {
    if (!Number.isInteger(page.pageIndex) || page.pageIndex < 0) {
      return err(
        createAppError({
          code: 'db.chapters.invalid_page_locator',
          message: 'Page locator indexes must be non-negative integers.',
        }),
      );
    }
    if (seen.has(page.pageIndex)) {
      return err(
        createAppError({
          code: 'db.chapters.duplicate_page_locator',
          message: 'A page locator list must not repeat a page index.',
          details: { pageIndex: page.pageIndex },
        }),
      );
    }
    if (page.url.trim().length === 0 || String(page.pageId).trim().length === 0) {
      return err(
        createAppError({
          code: 'db.chapters.invalid_page_locator',
          message: 'Page locators need a page id and URL.',
          details: { pageIndex: page.pageIndex },
        }),
      );
    }
    let locatorExpiresAt: string | undefined;
    if (page.locatorExpiresAt !== undefined) {
      locatorExpiresAt = parseLocatorExpiresAt(page.locatorExpiresAt);
      if (locatorExpiresAt === undefined) {
        return err(
          createAppError({
            code: 'db.chapters.invalid_page_locator',
            message: 'A page locator expiry must be an ISO-8601 timestamp.',
            details: { pageIndex: page.pageIndex },
          }),
        );
      }
    }
    seen.add(page.pageIndex);
    normalized.push({
      pageIndex: page.pageIndex,
      pageId: page.pageId,
      url: page.url,
      ...(page.referer !== undefined ? { referer: page.referer } : {}),
      ...(locatorExpiresAt !== undefined ? { locatorExpiresAt } : {}),
    });
  }

  const changed = withTransaction(db, (tx) => {
    const existing = tx
      .select({ id: chapterPages.id, pageIndex: chapterPages.pageIndex })
      .from(chapterPages)
      .where(eq(chapterPages.chapterId, chapterId))
      .all();
    const byIndex = new Map(existing.map((row) => [row.pageIndex, row]));
    for (const page of normalized) {
      const current = byIndex.get(page.pageIndex);
      if (current !== undefined) {
        tx.update(chapterPages)
          .set({
            imageUrl: page.url,
            imageReferer: page.referer ?? null,
            locatorExpiresAt: page.locatorExpiresAt ?? null,
          })
          .where(eq(chapterPages.id, current.id))
          .run();
      } else {
        tx.insert(chapterPages)
          .values({
            id: String(page.pageId),
            chapterId,
            pageIndex: page.pageIndex,
            imageUrl: page.url,
            imageReferer: page.referer ?? null,
            locatorExpiresAt: page.locatorExpiresAt ?? null,
          })
          .run();
      }
    }
    const keep = [...seen];
    const stale = existing.filter((row) => !seen.has(row.pageIndex));
    if (stale.length > 0) {
      tx.delete(chapterPages)
        .where(
          keep.length > 0
            ? and(eq(chapterPages.chapterId, chapterId), notInArray(chapterPages.pageIndex, keep))
            : eq(chapterPages.chapterId, chapterId),
        )
        .run();
    }
    return normalized.length;
  });

  return ok(changed);
}

/** A chapter's list fields, without pages: what a window holds while scrolling a chapter list. */
export interface ChapterRow {
  readonly id: ChapterId;
  readonly mangaId: MangaId;
  readonly providerMappingId: ProviderMappingId;
  readonly index: number;
  readonly title: string;
  readonly volume?: string;
  readonly publishedAt?: string;
  readonly releaseId?: string;
  /** Canonical content language, always present (`und` when unknown). */
  readonly language: string;
}

/** The most chapters one window request may load. */
export const CHAPTER_WINDOW_MAX = 500;

export interface ChapterWindowRequest {
  readonly mangaId: MangaId;
  /** Required: a whole-table or whole-title scan is refused. */
  readonly limit: number;
  /**
   * Tuple cursor: only chapters after `(afterIndex, afterId)` in index order.
   * The id half is required to visit every release exactly once across ties.
   */
  readonly afterIndex?: number;
  readonly afterId?: ChapterId;
  /** Only chapters at this index, for ties at a window's edge. */
  readonly exactIndex?: number;
  /** Only these canonical content languages. An empty normalized list is no match. */
  readonly languages?: readonly string[];
  /** Only chapters under this provider mapping; absent loads the title's active window. */
  readonly providerMappingId?: ProviderMappingId;
}

const chapterRowColumns = {
  id: chapters.id,
  mangaId: chapters.mangaId,
  providerMappingId: chapters.providerMappingId,
  index: chapters.chapterIndex,
  title: chapters.title,
  volume: chapters.volume,
  publishedAt: chapters.publishedAt,
  releaseId: chapters.releaseId,
  language: chapters.language,
};

function toChapterRow(row: {
  id: string;
  mangaId: string;
  providerMappingId: string;
  index: number;
  title: string;
  volume: string | null;
  publishedAt: string | null;
  releaseId: string | null;
  language: string;
}): ChapterRow {
  return {
    id: toChapterId(row.id),
    mangaId: toMangaId(row.mangaId),
    providerMappingId: toProviderMappingId(row.providerMappingId),
    index: row.index,
    title: row.title,
    language: row.language,
    ...(row.releaseId !== null && row.releaseId !== '' ? { releaseId: row.releaseId } : {}),
    ...(row.volume !== null && row.volume !== '' ? { volume: row.volume } : {}),
    ...(row.publishedAt !== null && row.publishedAt !== '' ? { publishedAt: row.publishedAt } : {}),
  };
}

/** One bounded window of a title's chapters in index order (ADR 0001, on-demand sync). */
export async function listChapterWindow(
  db: AppDrizzleDb,
  request: ChapterWindowRequest,
): Promise<ChapterRow[]> {
  const { mangaId, limit, afterIndex, afterId, exactIndex, providerMappingId } = request;
  if (!Number.isInteger(limit) || limit < 1 || limit > CHAPTER_WINDOW_MAX) {
    throw new RangeError(`A chapter window needs a limit from 1 to ${CHAPTER_WINDOW_MAX}.`);
  }
  if (afterId !== undefined && afterIndex === undefined) {
    throw new RangeError('A chapter window cursor id needs the index it continues from.');
  }
  const languages =
    request.languages === undefined ? undefined : normalizeContentLanguages(request.languages);
  if (languages !== undefined && languages.length === 0) return [];
  const conditions: SQL[] = [eq(chapters.mangaId, mangaId)];
  if (providerMappingId !== undefined) {
    conditions.push(eq(chapters.providerMappingId, providerMappingId));
  }
  if (afterIndex !== undefined) {
    const seek =
      afterId === undefined
        ? gt(chapters.chapterIndex, afterIndex)
        : or(
            gt(chapters.chapterIndex, afterIndex),
            and(eq(chapters.chapterIndex, afterIndex), gt(chapters.id, afterId)),
          );
    if (seek !== undefined) conditions.push(seek);
  }
  if (exactIndex !== undefined) conditions.push(eq(chapters.chapterIndex, exactIndex));
  if (languages !== undefined) {
    // Same rule as `contentLanguageMatches`: a base tag covers its script/region
    // variants (`pt` finds `pt-BR`), a specific tag only itself, and `und` only itself.
    const matches = languages.map((tag) => {
      if (tag === UNKNOWN_LANGUAGE_TAG || tag.includes('-')) return eq(chapters.language, tag);
      return or(eq(chapters.language, tag), like(chapters.language, `${tag}-%`));
    });
    const languageCondition = matches.length === 1 ? matches[0] : or(...matches);
    if (languageCondition !== undefined) conditions.push(languageCondition);
  }
  return db
    .select(chapterRowColumns)
    .from(chapters)
    .where(and(...conditions))
    .orderBy(asc(chapters.chapterIndex), asc(chapters.id))
    .limit(limit)
    .all()
    .map(toChapterRow);
}

/** The rows for chapters a window already holds, to apply a change broadcast. */
export async function getChapterRows(
  db: AppDrizzleDb,
  chapterIds: readonly ChapterId[],
): Promise<ChapterRow[]> {
  return readIdChunks(chapterIds, (chunk) =>
    db.select(chapterRowColumns).from(chapters).where(inArray(chapters.id, chunk)).all(),
  ).map(toChapterRow);
}
