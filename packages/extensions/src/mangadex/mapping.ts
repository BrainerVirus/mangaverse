import type { ContentRating, MangaTitle } from '@app/shared';
import {
  deriveLocatorExpiresAt,
  LOCATOR_EXPIRY_MAX_TTL_MS,
  LOCATOR_EXPIRY_MIN_TTL_MS,
  normalizeDeclaredLanguages,
  parseMangaDemographic,
  parseMangaStatus,
  parseReleaseYear,
  toProviderMangaId,
} from '@app/shared';
import type {
  ProviderChapter,
  ProviderDetails,
  ProviderPage,
  ProviderSearchResultItem,
  ProviderSeriesFacts,
  ProviderTag,
} from '@app/extensions-sdk';

import { mangadexCanonicalLanguage, mangadexWireLanguage } from './language-aliases.js';
import type { MdAtHome, MdChapterEntity, MdMangaEntity } from './schemas.js';

const COVER_BASE = 'https://uploads.mangadex.org/covers';

function pickFirst(map: Readonly<Record<string, string>>): string {
  return map['en'] ?? map['ja-ro'] ?? map['ja'] ?? Object.values(map)[0] ?? '';
}

/**
 * MangaDex locale maps are keyed by wire codes (`es-la`, `pt-br`, …). Callers
 * may hold canonical tags (`es-419`, `pt-BR`), so match each requested tag
 * through the same alias map the request layer uses.
 */
function matchedEntry(
  map: Readonly<Record<string, string>>,
  wireLocale: string,
): { readonly locale: string; readonly value: string } | undefined {
  for (const [locale, raw] of Object.entries(map)) {
    if (locale.toLowerCase() !== wireLocale) continue;
    const value = raw.trim();
    if (value.length > 0) return { locale, value };
  }
  return undefined;
}

function preferredTitle(
  manga: MdMangaEntity,
  languages: readonly string[],
): { readonly locale: string; readonly value: string } | undefined {
  const { title, altTitles } = manga.attributes;
  for (const language of languages) {
    const wireLocale = mangadexWireLanguage(language).toLowerCase();
    const canonical = matchedEntry(title, wireLocale);
    if (canonical !== undefined) return canonical;
    for (const alt of altTitles ?? []) {
      const localized = matchedEntry(alt, wireLocale);
      if (localized !== undefined) return localized;
    }
  }
  return undefined;
}

function pickLocalizedOptional(
  value: Readonly<Record<string, string>> | string | undefined,
  languages: readonly string[] = [],
): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value === 'string') return value.length > 0 ? value : undefined;
  for (const language of languages) {
    const match = matchedEntry(value, mangadexWireLanguage(language).toLowerCase());
    if (match !== undefined) return match.value;
  }
  const picked = pickFirst(value);
  return picked.length > 0 ? picked : undefined;
}

/** MangaDex serves each cover at 256 and 512px wide beside the original upload. */
const CARD_COVER_SUFFIX = '.256.jpg';

function resolveCoverUrl(manga: MdMangaEntity): string | undefined {
  const relation = manga.relationships?.find((rel) => rel.type === 'cover_art');
  const fileName = relation?.attributes?.fileName;
  if (fileName === undefined) return undefined;
  return `${COVER_BASE}/${manga.id}/${fileName}${CARD_COVER_SUFFIX}`;
}

/** The 512px rendition of a card cover, for full-width art; other URLs have none. */
export function mangadexLargeCoverUrl(coverUrl: string): string | undefined {
  if (!coverUrl.startsWith(`${COVER_BASE}/`) || !coverUrl.endsWith(CARD_COVER_SUFFIX)) {
    return undefined;
  }
  return `${coverUrl.slice(0, -CARD_COVER_SUFFIX.length)}.512.jpg`;
}

function mapContentRating(raw: string | undefined): ContentRating {
  switch (raw) {
    case 'safe':
      return 'safe';
    case 'suggestive':
      return 'suggestive';
    case 'erotica':
    case 'pornographic':
      return 'explicit';
    default:
      return 'unknown';
  }
}

/** What MangaDex says about the series itself; its lists and its title page say the same. */
function toSeriesFacts(manga: MdMangaEntity): ProviderSeriesFacts {
  const status = parseMangaStatus(manga.attributes.status ?? '');
  const releaseYear = parseReleaseYear(manga.attributes.year);
  const demographic = parseMangaDemographic(manga.attributes.publicationDemographic);
  const tags = toProviderTags(manga);
  return {
    ...(status !== undefined ? { status } : {}),
    ...(releaseYear !== undefined ? { releaseYear } : {}),
    ...(demographic !== undefined ? { demographic } : {}),
    ...(tags.length > 0 ? { tags } : {}),
  };
}

function peopleOf(manga: MdMangaEntity, type: 'author' | 'artist'): readonly string[] {
  const names = (manga.relationships ?? []).flatMap((relation) =>
    relation.type === type && relation.attributes?.name !== undefined
      ? [relation.attributes.name]
      : [],
  );
  return [...new Set(names)];
}

export function toSearchItem(
  manga: MdMangaEntity,
  languages: readonly string[] = [],
): ProviderSearchResultItem {
  const coverUrl = resolveCoverUrl(manga);
  const description = pickLocalizedOptional(manga.attributes.description, languages);
  return {
    providerMangaId: toProviderMangaId(manga.id),
    title:
      preferredTitle(manga, languages)?.value ?? (pickFirst(manga.attributes.title) || 'Untitled'),
    ...(description !== undefined ? { description } : {}),
    ...(coverUrl !== undefined ? { coverUrl } : {}),
    ...toSeriesFacts(manga),
  };
}

function toTitles(manga: MdMangaEntity, languages: readonly string[]): readonly MangaTitle[] {
  const titles: MangaTitle[] = [];
  const seen = new Set<string>();
  const push = (locale: string, value: string) => {
    const trimmed = value.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) return;
    seen.add(trimmed);
    titles.push({ value: trimmed, locale });
  };

  const preferred = preferredTitle(manga, languages);
  if (preferred !== undefined) push(preferred.locale, preferred.value);
  for (const [locale, value] of Object.entries(manga.attributes.title)) {
    push(locale, value);
  }
  for (const alt of manga.attributes.altTitles ?? []) {
    for (const [locale, value] of Object.entries(alt)) {
      push(locale, value);
    }
  }
  return titles;
}

function toProviderTags(manga: MdMangaEntity): readonly ProviderTag[] {
  const tags: ProviderTag[] = [];
  for (const tag of manga.attributes.tags ?? []) {
    const name = tag.attributes?.name;
    if (name === undefined) continue;
    const label = pickLocalizedOptional(name);
    if (label === undefined) continue;
    tags.push({ id: label.toLowerCase(), label });
  }
  return tags;
}

export function toDetails(
  manga: MdMangaEntity,
  languages: readonly string[] = [],
): ProviderDetails {
  const description = pickLocalizedOptional(manga.attributes.description, languages);
  const coverUrl = resolveCoverUrl(manga);
  const authors = peopleOf(manga, 'author');
  const artists = peopleOf(manga, 'artist');
  const available = manga.attributes.availableTranslatedLanguages;
  return {
    providerMangaId: toProviderMangaId(manga.id),
    titles: toTitles(manga, languages),
    ...(description !== undefined ? { description } : {}),
    ...(coverUrl !== undefined ? { coverUrl } : {}),
    contentRating: mapContentRating(manga.attributes.contentRating),
    ...toSeriesFacts(manga),
    ...(authors.length > 0 ? { authors } : {}),
    ...(artists.length > 0 ? { artists } : {}),
    ...(manga.attributes.lastChapter !== undefined
      ? { finalChapter: manga.attributes.lastChapter }
      : {}),
    ...(available !== undefined && available.length > 0
      ? { availableLanguages: normalizeDeclaredLanguages(available.map(mangadexCanonicalLanguage)) }
      : {}),
  };
}

function formatChapterTitle(attributes: MdChapterEntity['attributes']): string {
  const chapterNumber = attributes.chapter?.trim();
  const chapterTitle = attributes.title?.trim();
  if (
    chapterNumber !== undefined &&
    chapterNumber.length > 0 &&
    chapterTitle !== undefined &&
    chapterTitle.length > 0
  ) {
    return `Ch. ${chapterNumber} - ${chapterTitle}`;
  }
  if (chapterTitle !== undefined && chapterTitle.length > 0) {
    return chapterTitle;
  }
  if (chapterNumber !== undefined && chapterNumber.length > 0) {
    return `Chapter ${chapterNumber}`;
  }
  return 'Chapter';
}

/**
 * Maps feed entities to chapters. Unreadable entries (`pages: 0`) are dropped —
 * they cannot be opened. Identity is the exact release (`entity.id`), never the
 * chapter number: same-number translations and same-language groups are distinct
 * rows, and the number is display order only (S8).
 */
export function toChapters(
  entities: readonly MdChapterEntity[],
  fallbackStart = 1,
): readonly ProviderChapter[] {
  const sorted = entities
    .filter((entity) => (entity.attributes.pages ?? 1) > 0)
    .map((entity, offset) => {
      const parsed = Number.parseFloat(entity.attributes.chapter ?? '');
      const publishedAt = entity.attributes.publishAt;
      return {
        id: entity.id,
        releaseId: entity.id,
        ...(entity.attributes.translatedLanguage !== undefined
          ? { language: mangadexCanonicalLanguage(entity.attributes.translatedLanguage) }
          : {}),
        title: formatChapterTitle(entity.attributes),
        index: Number.isFinite(parsed) ? parsed : fallbackStart + offset,
        ...(entity.attributes.volume !== undefined &&
        entity.attributes.volume !== null &&
        entity.attributes.volume.trim().length > 0
          ? { volume: entity.attributes.volume.trim() }
          : {}),
        ...(publishedAt !== undefined ? { publishedAt } : {}),
      } satisfies ProviderChapter;
    })
    .sort((a, b) => a.index - b.index || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const seenReleases = new Set<string>();
  return sorted.filter((chapter) => {
    if (seenReleases.has(chapter.id)) return false;
    seenReleases.add(chapter.id);
    return true;
  });
}

/**
 * Conservative locator TTL assumption for MangaDex at-home responses. The API
 * documents a 15-minute guarantee for `.baseUrl` and no expiry field/header in
 * the response shape (`GET /at-home/server/{chapterId}` has only result,
 * baseUrl and chapter fields). We refresh 5 minutes early: 10 minutes from
 * response receipt, clamped to 1–15 minutes. A response that carries the
 * optional `expiresAt` field (used by replay fixtures / forward-compatible
 * providers) takes precedence as the explicit typed signal.
 */
export const MANGADEX_AT_HOME_LOCATOR_TTL_MS = 10 * 60_000;
export const MANGADEX_AT_HOME_LOCATOR_TTL_MIN_MS = LOCATOR_EXPIRY_MIN_TTL_MS;
export const MANGADEX_AT_HOME_LOCATOR_TTL_MAX_MS = LOCATOR_EXPIRY_MAX_TTL_MS;

export interface ToPagesOptions {
  /** Clock at response receipt; injectable for deterministic expiry tests. */
  readonly nowMs?: number;
  /** Conservative TTL override, clamped to the at-home bounds. */
  readonly locatorTtlMs?: number;
}

/**
 * Builds page URLs. When the requested quality is `data-saver` but the chapter
 * has no saver renditions, both the folder and the filenames fall back to the
 * original data rendition together — mixing a saver folder with data filenames
 * would produce broken URLs. Each page carries the same typed locator expiry
 * because the at-home base URL is chapter-scoped.
 */
export function toPages(
  atHome: MdAtHome,
  quality: 'data' | 'data-saver',
  options: ToPagesOptions = {},
): readonly ProviderPage[] {
  const useSaver = quality === 'data-saver' && atHome.dataSaver.length > 0;
  const folder = useSaver ? 'data-saver' : 'data';
  const files = useSaver ? atHome.dataSaver : atHome.data;
  const locatorExpiresAt = deriveLocatorExpiresAt({
    explicit: atHome.expiresAt,
    nowMs: options.nowMs ?? Date.now(),
    ttlMs: options.locatorTtlMs ?? MANGADEX_AT_HOME_LOCATOR_TTL_MS,
    minTtlMs: MANGADEX_AT_HOME_LOCATOR_TTL_MIN_MS,
    maxTtlMs: MANGADEX_AT_HOME_LOCATOR_TTL_MAX_MS,
  });
  return files.map((file, index) => ({
    index,
    imageUrl: `${atHome.baseUrl}/${folder}/${atHome.hash}/${file}`,
    locatorExpiresAt,
  }));
}
