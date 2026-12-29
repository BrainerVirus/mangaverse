import * as z from 'zod';
import type {
  ProviderChapterNews,
  ProviderCommunityNumbers,
} from '@app/extensions-sdk/contract-types';

import { payloadError } from './errors.js';

/**
 * Zod schemas for the MangaDex endpoints this provider consumes. A mismatch is
 * payload drift: it throws `payloadError(endpoint, detail)`, never an empty result.
 *
 * Every schema rebuilds its output so absent optional fields stay absent
 * (`exactOptionalPropertyTypes`) and locale maps keep only their string entries,
 * exactly as the hand-rolled validators did.
 *
 * Ruling (2026-10-17): the standard runtime parser, not `z.compile()`. CSP does
 * not forbid AOT; under the Electron production CSP `z.compile()` silently
 * returns the schema uncompiled, so its ~7 KB bundle cost is paid with no
 * speedup. See the ledger ruling on `feat/mangadex-zod-schemas` before switching.
 */

interface MdRelationship {
  readonly type: string;
  readonly id: string;
  readonly attributes?: { readonly fileName?: string; readonly name?: string };
}

export interface MdMangaEntity {
  readonly id: string;
  readonly attributes: {
    readonly title: Readonly<Record<string, string>>;
    readonly altTitles?: readonly Readonly<Record<string, string>>[];
    readonly description?: Readonly<Record<string, string>> | string;
    readonly status?: string;
    readonly year?: number;
    readonly publicationDemographic?: string;
    readonly lastChapter?: string;
    readonly contentRating?: string;
    readonly tags?: readonly {
      readonly attributes?: { readonly name?: Readonly<Record<string, string>> };
    }[];
    readonly availableTranslatedLanguages?: readonly string[];
  };
  readonly relationships?: readonly MdRelationship[];
}

export interface MdChapterEntity {
  readonly id: string;
  readonly attributes: {
    readonly chapter?: string | null;
    readonly title?: string | null;
    readonly volume?: string | null;
    readonly translatedLanguage?: string;
    readonly publishAt?: string;
    /** Page count; 0 marks an unreadable/external entry on MangaDex. */
    readonly pages?: number;
  };
}

export interface MdAtHome {
  readonly baseUrl: string;
  readonly hash: string;
  readonly data: readonly string[];
  readonly dataSaver: readonly string[];
  /**
   * Optional provider expiry field (ISO-8601 string or epoch number). MangaDex's
   * documented at-home response has no expiry field or header, so real
   * responses fall back to the conservative TTL in `mapping.ts`; fixtures may
   * supply this typed signal to exercise short expiry.
   */
  readonly expiresAt?: unknown;
}

export interface MdCollection {
  readonly entities: readonly MdMangaEntity[];
  readonly total?: number;
}

export interface MdFeed {
  readonly chapters: readonly MdChapterEntity[];
}

/** A locale map: a plain object with at least one string entry. */
function hasStringEntry(value: unknown): value is Readonly<Record<string, unknown>> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).some((entry) => typeof entry === 'string')
  );
}

/** Keeps only the string entries; the check already proved there is one. */
function toStringMap(value: Readonly<Record<string, unknown>>): Readonly<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string') out[key] = entry;
  }
  return out;
}

const nonEmptyStringMap = z.custom<Readonly<Record<string, string>>>(hasStringEntry, {
  error: 'must contain at least one string entry',
});

/** Optional text: absent, null, empty and non-string all collapse to "not there". */
const optionalString = z
  .unknown()
  .optional()
  .transform((value) => (typeof value === 'string' && value.length > 0 ? value : undefined));

const relationshipSchema = z
  .object({
    type: z.string().min(1),
    id: z.string().min(1),
    attributes: z.object({ fileName: optionalString, name: optionalString }).optional(),
  })
  .transform((raw): MdRelationship => {
    const { fileName, name } = raw.attributes ?? {};
    const attributes = {
      ...(fileName !== undefined ? { fileName } : {}),
      ...(name !== undefined ? { name } : {}),
    };
    return {
      type: raw.type,
      id: raw.id,
      ...(Object.keys(attributes).length > 0 ? { attributes } : {}),
    };
  });

/** A plain-string tag name is malformed and must be rejected, not dropped. */
const tagSchema = z
  .object({
    attributes: z.object({ name: nonEmptyStringMap.optional() }).optional(),
  })
  .transform((raw): NonNullable<MdMangaEntity['attributes']['tags']>[number] => {
    const name = raw.attributes?.name;
    return name === undefined ? {} : { attributes: { name: toStringMap(name) } };
  });

/**
 * A string, null or plain locale map is valid. MangaDex sends empty maps on real
 * records, so an empty map means "no description"; a number, array or other
 * malformed value is still payload drift.
 */
const descriptionSchema = z
  .custom<Readonly<Record<string, unknown>> | string | null>(
    (value) =>
      value === null ||
      typeof value === 'string' ||
      (typeof value === 'object' &&
        value !== null &&
        !Array.isArray(value) &&
        (Object.keys(value).length === 0 || hasStringEntry(value))),
    { error: 'must be a string, a non-empty locale map with a string entry, or null' },
  )
  .optional()
  .transform((value): Readonly<Record<string, string>> | string | undefined => {
    if (value === undefined || value === null) return undefined;
    if (typeof value === 'string') return value.length > 0 ? value : undefined;
    return hasStringEntry(value) ? toStringMap(value) : undefined;
  });

const mangaEntitySchema = z
  .object({
    id: z.string().min(1),
    attributes: z.object({
      title: nonEmptyStringMap,
      altTitles: z.array(nonEmptyStringMap).optional(),
      description: descriptionSchema.optional(),
      status: optionalString,
      year: z
        .unknown()
        .optional()
        .transform((value) => (typeof value === 'number' ? value : undefined)),
      publicationDemographic: optionalString,
      lastChapter: optionalString,
      contentRating: optionalString,
      tags: z.array(tagSchema).optional(),
      // Only narrows the language picker, so anything odd in it is dropped, never payload drift.
      availableTranslatedLanguages: z
        .unknown()
        .optional()
        .transform((value) =>
          Array.isArray(value)
            ? value.filter((entry): entry is string => typeof entry === 'string')
            : undefined,
        ),
    }),
    relationships: z.array(relationshipSchema).optional(),
  })
  .transform((raw): MdMangaEntity => {
    const { title, altTitles, description, status, contentRating, tags } = raw.attributes;
    const { year, publicationDemographic, lastChapter } = raw.attributes;
    const languages = raw.attributes.availableTranslatedLanguages;
    return {
      id: raw.id,
      attributes: {
        title: toStringMap(title),
        ...(altTitles !== undefined ? { altTitles: altTitles.map(toStringMap) } : {}),
        ...(description !== undefined ? { description } : {}),
        ...(status !== undefined ? { status } : {}),
        ...(year !== undefined ? { year } : {}),
        ...(publicationDemographic !== undefined ? { publicationDemographic } : {}),
        ...(lastChapter !== undefined ? { lastChapter } : {}),
        ...(contentRating !== undefined ? { contentRating } : {}),
        ...(tags !== undefined ? { tags } : {}),
        ...(languages !== undefined ? { availableTranslatedLanguages: languages } : {}),
      },
      ...(raw.relationships !== undefined ? { relationships: raw.relationships } : {}),
    };
  });

const chapterEntitySchema = z
  .object({
    id: z.string().min(1),
    attributes: z
      .object({
        // Chapter/title/volume coerce to null on any non-string; MangaDex sends nulls.
        chapter: z
          .unknown()
          .optional()
          .transform((value) => (typeof value === 'string' ? value : null)),
        title: z
          .unknown()
          .optional()
          .transform((value) => (typeof value === 'string' ? value : null)),
        volume: z
          .unknown()
          .optional()
          .transform((value) => (typeof value === 'string' ? value : null)),
        translatedLanguage: optionalString,
        publishAt: optionalString,
        // A non-number page count is dropped, not rejected — same as the old validator.
        pages: z
          .unknown()
          .optional()
          .transform((value) => (typeof value === 'number' ? value : undefined)),
      })
      .transform((raw): MdChapterEntity['attributes'] => {
        const { chapter, title, volume, translatedLanguage, publishAt, pages } = raw;
        return {
          chapter,
          title,
          volume,
          ...(translatedLanguage !== undefined ? { translatedLanguage } : {}),
          ...(publishAt !== undefined ? { publishAt } : {}),
          ...(pages !== undefined ? { pages } : {}),
        };
      }),
  })
  .transform((raw): MdChapterEntity => ({ id: raw.id, attributes: raw.attributes }));

const collectionSchema = z
  .object({
    data: z.array(mangaEntitySchema),
    // A non-number total is dropped, not rejected — same as the old validator.
    total: z
      .unknown()
      .optional()
      .transform((value) => (typeof value === 'number' ? value : undefined)),
  })
  .transform((raw): MdCollection => ({
    entities: raw.data,
    ...(raw.total !== undefined ? { total: raw.total } : {}),
  }));

const detailSchema = z
  .object({ data: mangaEntitySchema })
  .transform((raw): MdMangaEntity => raw.data);

const feedSchema = z
  .object({ data: z.array(chapterEntitySchema) })
  .transform((raw): MdFeed => ({ chapters: raw.data }));

const atHomeSchema = z
  .object({
    baseUrl: z.string().min(1),
    expiresAt: z.unknown().optional(),
    chapter: z.object({
      hash: z.string().min(1),
      data: z.array(z.string().min(1)),
      dataSaver: z.array(z.string().min(1)).default([]),
    }),
  })
  .transform((raw): MdAtHome => ({
    baseUrl: raw.baseUrl,
    hash: raw.chapter.hash,
    data: raw.chapter.data,
    dataSaver: raw.chapter.dataSaver,
    ...(raw.expiresAt !== undefined ? { expiresAt: raw.expiresAt } : {}),
  }));

/**
 * Readers' scores and followers by title. `average` is null until someone votes, and then `bayesian` is only the
 * site's prior, so such a title has no score. Bayesian keeps a lone 10 from topping the page.
 */
const statisticsSchema = z
  .object({
    statistics: z.record(
      z.string(),
      z.object({
        rating: z
          .object({
            average: z.number().min(0).max(10).nullish(),
            bayesian: z.number().min(0).max(10).nullish(),
          })
          .nullish(),
        follows: z.number().nullish().catch(undefined),
      }),
    ),
  })
  .transform((raw): ReadonlyMap<string, ProviderCommunityNumbers> => {
    const numbers = new Map<string, ProviderCommunityNumbers>();
    for (const [id, { rating, follows }] of Object.entries(raw.statistics)) {
      const score = rating?.average == null ? 0 : (rating.bayesian ?? rating.average);
      const followers = follows ?? 0;
      if (score <= 0 && followers <= 0) continue;
      numbers.set(id, {
        ...(score > 0 ? { score } : {}),
        ...(followers > 0 ? { followers } : {}),
      });
    }
    return numbers;
  });

/** The newest chapters across the source, newest first, gathered by title. */
const chapterNewsSchema = z
  .object({
    data: z.array(
      z.object({
        attributes: z.object({ chapter: z.string().nullish() }),
        relationships: z.array(z.object({ type: z.string(), id: z.string() })).default([]),
      }),
    ),
  })
  .transform((raw): ReadonlyMap<string, ProviderChapterNews> => {
    const byTitle = new Map<string, Set<string>>();
    for (const { attributes, relationships } of raw.data) {
      const id = relationships.find((relation) => relation.type === 'manga')?.id;
      // A one-shot has no chapter number, and then there is nothing to say.
      if (id === undefined || attributes.chapter == null || attributes.chapter === '') continue;
      byTitle.set(id, (byTitle.get(id) ?? new Set()).add(attributes.chapter));
    }
    return new Map(
      [...byTitle].map(([id, chapters]) => [
        id,
        // One chapter uploaded in three languages is one new chapter.
        { chapter: highestChapter(chapters), newChapters: chapters.size },
      ]),
    );
  });

/** Titles upload several chapters at once in any order, so the newest is the highest number. */
function highestChapter(chapters: ReadonlySet<string>): string {
  return [...chapters].reduce((best, chapter) =>
    Number.parseFloat(chapter) > Number.parseFloat(best) ? chapter : best,
  );
}

/** Names the first failing field; message wording is not part of the contract. */
function detailOf(error: z.ZodError): string {
  const issue = error.issues[0];
  if (issue === undefined) return 'payload does not match the expected shape';
  const path = issue.path.join('.');
  return path.length > 0 ? `${path}: ${issue.message}` : issue.message;
}

function parseWith<T extends z.ZodType>(schema: T, value: unknown, endpoint: string): z.output<T> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw payloadError(endpoint, detailOf(result.error));
  }
  return result.data;
}

export function parseCollectionResponse(json: unknown, endpoint: string): MdCollection {
  return parseWith(collectionSchema, json, endpoint);
}

export function parseChapterNewsResponse(
  json: unknown,
  endpoint: string,
): ReadonlyMap<string, ProviderChapterNews> {
  return parseWith(chapterNewsSchema, json, endpoint);
}

export function parseStatisticsResponse(
  json: unknown,
  endpoint: string,
): ReadonlyMap<string, ProviderCommunityNumbers> {
  return parseWith(statisticsSchema, json, endpoint);
}

export function parseDetailResponse(json: unknown, endpoint: string): MdMangaEntity {
  return parseWith(detailSchema, json, endpoint);
}

export function parseFeedResponse(json: unknown, endpoint: string): MdFeed {
  return parseWith(feedSchema, json, endpoint);
}

export function parseAtHomeResponse(json: unknown, endpoint: string): MdAtHome {
  return parseWith(atHomeSchema, json, endpoint);
}
