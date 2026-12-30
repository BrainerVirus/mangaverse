import type { AppDrizzleDb } from '@app/db/browser';
import type { MessageDescriptor } from '@lingui/core';
import { msg } from '@lingui/core/macro';
import {
  applyExplicitContentGate,
  loadProviderSettings,
  recordProviderFailure,
} from '@app/extensions';
import type { ProviderContract } from '@app/extensions-sdk';
import {
  contentLanguageMatches,
  createAppError,
  isCancellationError,
  providerApprovalRevision,
} from '@app/shared';
import type { MangaIdentity, ProviderCallSelection, ProviderSettingsValues } from '@app/shared';
import type { DiscoverSection } from '@/features/search';
import { i18n } from '@/i18n/runtime';
import {
  DISCOVER_PREVIEW_SIZE,
  DISCOVER_SECTION_PAGE_SIZE,
} from '@/features/search/discover-sizes';

import { trackAnswerDate } from '../lib/answer-date.js';
import { providerCallError } from '../lib/provider-failure.js';
import { providerQueryScopeKey } from '../lib/provider-query-scope.js';
import { loadProviderCallSelection } from '../lib/provider-selection.js';
import { noteProviderFailure, noteProviderSuccess } from '../lib/provider-source-status.js';
import {
  listProviderBindings,
  readInstalledExtensions,
  resolveInstalledProvider,
  resolveInstalledProviderFrom,
  type ProviderAppBinding,
  type ProviderSectionDefinition,
} from '../lib/provider-registry.js';

export const PROVIDER_SECTION_PAGE_SIZE = DISCOVER_SECTION_PAGE_SIZE;
const PROVIDER_SECTION_PREVIEW_SIZE = DISCOVER_PREVIEW_SIZE;
/**
 * Discover is interactive: a silent 30s socket wait or a multi-minute rate-gate
 * park reads as a hung page. Bound the request and expose the gate's horizon
 * instead, so the user sees a typed "rate limited / timed out" row with Retry.
 */
const DISCOVER_REQUEST_TIMEOUT_MS = 15_000;
const DISCOVER_GATE_WAIT_MS = 10_000;

/**
 * A required-language section is offered only when the effective selection is
 * explicit and covers its language: `all` and other languages stay focused on
 * their own sections, and the rail never renders as an empty placeholder.
 */
function sectionAvailableForSelection(
  section: ProviderSectionDefinition,
  selection: ProviderCallSelection,
): boolean {
  if (section.requiresLanguage === undefined) return true;
  if (selection.resolution.noMatch) return false;
  if (selection.contentSelection.kind !== 'only') return false;
  return selection.contentSelection.tags.some((tag) =>
    contentLanguageMatches(section.requiresLanguage ?? '', tag),
  );
}

/**
 * Only sections the provider's declared capabilities can serve. When a call
 * selection is supplied, curated sections whose required language it excludes
 * are left out instead of rendering empty.
 */
export function getEnabledSections(
  binding: ProviderAppBinding,
  capabilities: Readonly<Record<string, boolean | undefined>>,
  selection?: ProviderCallSelection,
): readonly ProviderSectionDefinition[] {
  return binding.sections.filter(
    (section) =>
      capabilities[section.capability] === true &&
      (selection === undefined || sectionAvailableForSelection(section, selection)),
  );
}

/**
 * Discover section titles are app chrome, not provider data: the provider
 * package supplies a stable section id and an English fallback title. Known
 * ids resolve from the active catalog so Spanish and every other locale show
 * localized headings while deep links and query keys keep using the id.
 * Unknown ids keep the provider's title untouched.
 */
const SECTION_TITLE_DESCRIPTORS: Readonly<Record<string, MessageDescriptor>> = {
  latest: msg({ id: 'discover.section.latest', message: 'Latest updates' }),
  trending: msg({ id: 'discover.section.trending', message: 'Trending this month' }),
  popular: msg({ id: 'discover.section.popular', message: 'Popular' }),
  recent: msg({ id: 'discover.section.recent', message: 'Recently added' }),
  'top-rated': msg({ id: 'discover.section.topRated', message: 'Top rated' }),
  'spanish-webtoons': msg({
    id: 'discover.section.spanishWebtoons',
    message: 'Spanish webtoons',
  }),
  'spanish-webtoons-new': msg({
    id: 'discover.section.newSpanishWebtoons',
    message: 'New Spanish webtoons',
  }),
  finished: msg({ id: 'discover.section.finished', message: 'Finished: read in one go' }),
  'genre-action': msg({ id: 'discover.genre.action', message: 'Action' }),
  'genre-romance': msg({ id: 'discover.genre.romance', message: 'Romance' }),
  'genre-horror': msg({ id: 'discover.genre.horror', message: 'Horror' }),
  'genre-slice-of-life': msg({ id: 'discover.genre.sliceOfLife', message: 'Slice of life' }),
  'genre-fantasy': msg({ id: 'discover.genre.fantasy', message: 'Fantasy' }),
  'genre-sports': msg({ id: 'discover.genre.sports', message: 'Sports' }),
  'genre-comedy': msg({ id: 'discover.genre.comedy', message: 'Comedy' }),
  'genre-drama': msg({ id: 'discover.genre.drama', message: 'Drama' }),
  'genre-adventure': msg({ id: 'discover.genre.adventure', message: 'Adventure' }),
  'genre-mystery': msg({ id: 'discover.genre.mystery', message: 'Mystery' }),
  'genre-sci-fi': msg({ id: 'discover.genre.sciFi', message: 'Sci-fi' }),
  'genre-psychological': msg({ id: 'discover.genre.psychological', message: 'Psychological' }),
};

export function localizeSectionTitle(sectionId: string, providerTitle: string): string {
  const descriptor = SECTION_TITLE_DESCRIPTORS[sectionId];
  return descriptor === undefined ? providerTitle : i18n._(descriptor);
}

function localizeSection(section: ProviderSectionDefinition): ProviderSectionDefinition {
  return { ...section, title: localizeSectionTitle(section.id, section.title) };
}

/** A section or a genre: both open as one paged list. */
function findSection(
  binding: ProviderAppBinding,
  sectionId: string,
): ProviderSectionDefinition | undefined {
  return [...binding.sections, ...(binding.genres ?? [])].find((entry) => entry.id === sectionId);
}

export function getSectionTitle(binding: ProviderAppBinding, sectionId: string): string | null {
  const section = findSection(binding, sectionId);
  return section === undefined ? null : localizeSectionTitle(section.id, section.title);
}

async function fetchSection(
  db: AppDrizzleDb,
  provider: ProviderContract,
  binding: ProviderAppBinding,
  sectionId: string,
  page: number,
  limit: number,
  settings: ProviderSettingsValues,
  selection: ProviderCallSelection,
  signal?: AbortSignal,
) {
  const section = findSection(binding, sectionId);
  if (section === undefined || !sectionAvailableForSelection(section, selection)) {
    return null;
  }

  const answer = trackAnswerDate();
  const ctx = {
    manifest: provider.manifest,
    providerId: binding.providerId,
    settings,
    contentSelection: selection.contentSelection,
    contentSelectionResolution: selection.resolution,
    ...(signal !== undefined ? { signal } : {}),
    timeoutMs: DISCOVER_REQUEST_TIMEOUT_MS,
    maxGateWaitMs: DISCOVER_GATE_WAIT_MS,
    onAnswerAge: answer.onAnswerAge,
  };
  const browse = provider[section.browse]?.bind(provider);
  if (browse === undefined) {
    return null;
  }

  const result = await browse(ctx, {
    page,
    limit,
    ...(section.tagId === undefined ? {} : { tagId: section.tagId }),
  });
  const items = section.ownPageSize === true ? result.items : result.items.slice(0, limit);
  noteProviderSuccess(db, binding.providerId, answer);
  return {
    results: answer.date(binding.toSearchIdentities(items)),
    hasMore: result.hasMore ?? false,
  };
}

export interface ProviderSectionPage {
  readonly results: readonly MangaIdentity[];
  readonly hasMore: boolean;
  readonly offset: number;
}

/** Where a list goes on: an offset in the section, or in the shop's other titles after its end. */
export type ProviderSectionPosition = number | { readonly rest: number };

/** The sections with a shop's most titles, in the order they are worth going on with. */
const REST_SECTIONS = ['popular', 'latest', 'recent', 'top-rated', 'finished'] as const;

/** The section whose titles follow when `sectionId` has no more: one that has pages of its own. */
export function restSectionOf(binding: ProviderAppBinding, sectionId: string): string | undefined {
  return REST_SECTIONS.find(
    (id) =>
      id !== sectionId &&
      binding.sections.some((section) => section.id === id && section.onePage !== true),
  );
}

/**
 * The next place to load from, or nothing at the real end. A site with no more titles often sends
 * its last page again, so a page that brings nothing new ends the list it belongs to.
 */
export function nextSectionPosition(
  binding: ProviderAppBinding,
  sectionId: string,
  pages: readonly ProviderSectionPage[],
  positions: readonly ProviderSectionPosition[],
): ProviderSectionPosition | undefined {
  const last = pages.at(-1);
  const position = positions.at(-1);
  if (last === undefined || position === undefined) return undefined;
  const inRest = typeof position !== 'number';
  const seen = new Set(
    pages
      .slice(0, -1)
      .filter((_, index) => (typeof positions[index] !== 'number') === inRest)
      .flatMap((page) => page.results.map((manga) => manga.id)),
  );
  const goesOn = last.hasMore && last.results.some((manga) => !seen.has(manga.id));
  const next = last.offset + PROVIDER_SECTION_PAGE_SIZE;
  if (inRest) return goesOn ? { rest: next } : undefined;
  if (goesOn) return next;
  const empty = pages.every((page) => page.results.length === 0);
  return empty || restSectionOf(binding, sectionId) === undefined ? undefined : { rest: 0 };
}

/** Each title once. */
export function uniqueTitles(results: readonly MangaIdentity[]) {
  const seen = new Set<string>();
  return results.filter(({ id }) => {
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/** The section's own titles, and the shop's other ones without those: each title once. */
export function splitSectionPages(
  data:
    | {
        readonly pages: readonly ProviderSectionPage[];
        readonly pageParams: readonly unknown[];
      }
    | undefined,
) {
  const titles = (inRest: boolean) =>
    (data?.pages ?? [])
      .filter((_, index) => (typeof data?.pageParams[index] !== 'number') === inRest)
      .flatMap((page) => page.results);
  const results = uniqueTitles(titles(false));
  const own = new Set(results.map((manga) => manga.id));
  return { results, rest: uniqueTitles(titles(true)).filter((manga) => !own.has(manga.id)) };
}

export async function fetchProviderSectionPage(
  db: AppDrizzleDb,
  binding: ProviderAppBinding,
  sectionId: string,
  offset: number,
  limit: number,
  signal?: AbortSignal,
  explicitContent = false,
): Promise<ProviderSectionPage> {
  const page = Math.floor(offset / Math.max(limit, 1)) + 1;
  const provider = await resolveInstalledProvider(db, binding.providerId);
  if (provider === null) {
    return { results: [], hasMore: false, offset };
  }
  const settings = applyExplicitContentGate(
    await loadProviderSettings(db, binding.providerId),
    explicitContent,
  );
  const selection = await loadProviderCallSelection({
    db,
    manifestLanguages: provider.manifest.languages,
    settings,
  });
  if (selection.resolution.noMatch) {
    return { results: [], hasMore: false, offset };
  }
  const fetched = await fetchSection(
    db,
    provider,
    binding,
    sectionId,
    page,
    limit,
    settings,
    selection,
    signal,
  ).catch(async (error: unknown) => {
    if (signal?.aborted === true || isCancellationError(error)) throw error;
    const failure = {
      providerId: binding.providerId,
      operation: 'discover',
      error,
      ...(signal !== undefined ? { signal } : {}),
    } as const;
    noteProviderFailure(db, failure);
    await recordProviderFailure(db, failure);
    throw providerCallError(error, binding.providerId);
  });
  if (fetched === null) {
    return { results: [], hasMore: false, offset };
  }
  return { results: fetched.results, hasMore: fetched.hasMore, offset };
}

/** The installed-provider descriptors Discover needs before it asks for any section. */
export interface DiscoverProviderDescriptor {
  readonly providerId: string;
  readonly providerName: string;
  readonly sections: readonly ProviderSectionDefinition[];
  readonly genres?: readonly ProviderSectionDefinition[] | undefined;
  /** Normalized effective selection + approval revision for query-key scoping. */
  readonly selectionScopeKey?: string | undefined;
  readonly contentNoMatch?: boolean | undefined;
  readonly available?: readonly string[] | undefined;
}

/**
 * Reads the install table once and returns every enabled provider that can
 * serve at least one section. A broken provider or malformed manifest is
 * skipped; the rest of the strip still renders.
 */
export async function fetchDiscoverProviders(
  db: AppDrizzleDb,
): Promise<readonly DiscoverProviderDescriptor[]> {
  const installed = await readInstalledExtensions(db);
  const base: {
    readonly binding: ProviderAppBinding;
    readonly provider: ProviderContract;
  }[] = [];
  for (const binding of listProviderBindings()) {
    try {
      const provider = resolveInstalledProviderFrom(installed, binding.providerId);
      if (provider === null) continue;
      const sections = getEnabledSections(binding, provider.manifest.capabilities);
      if (sections.length === 0) continue;
      base.push({ binding, provider });
    } catch {
      // A provider that throws while resolving, or ships a malformed manifest,
      // must not blank the whole feed.
    }
  }
  const descriptors = await Promise.all(
    base.map(async ({ binding, provider }): Promise<DiscoverProviderDescriptor | null> => {
      const settings = applyExplicitContentGate(
        await loadProviderSettings(db, binding.providerId),
        false,
      );
      const selection = await loadProviderCallSelection({
        db,
        manifestLanguages: provider.manifest.languages,
        settings,
      });
      const sections = getEnabledSections(binding, provider.manifest.capabilities, selection).map(
        localizeSection,
      );
      if (sections.length === 0) return null;
      const rawGenres = binding.genres ?? provider.discoverGenres;
      return {
        providerId: binding.providerId,
        providerName: provider.manifest.name,
        sections,
        genres:
          provider.manifest.capabilities['discovery.browse'] === true &&
          rawGenres !== undefined &&
          rawGenres.length > 0
            ? rawGenres.map(localizeSection)
            : undefined,
        selectionScopeKey: providerQueryScopeKey({
          approvalRevision: providerApprovalRevision(provider.manifest),
          resolution: selection.resolution,
        }),
        contentNoMatch: selection.resolution.noMatch,
        available: selection.resolution.available,
      };
    }),
  );
  return descriptors.filter(
    (descriptor): descriptor is DiscoverProviderDescriptor => descriptor !== null,
  );
}

async function fetchSectionPreviewFor(
  db: AppDrizzleDb,
  provider: ProviderContract,
  binding: ProviderAppBinding,
  section: ProviderSectionDefinition,
  signal: AbortSignal | undefined,
  explicitContent: boolean,
): Promise<DiscoverSection> {
  const settings = applyExplicitContentGate(
    await loadProviderSettings(db, binding.providerId),
    explicitContent,
  );
  const selection = await loadProviderCallSelection({
    db,
    manifestLanguages: provider.manifest.languages,
    settings,
  });
  if (selection.resolution.noMatch) {
    return {
      id: section.id,
      title: localizeSectionTitle(section.id, section.title),
      capability: section.capability,
      results: [],
      status: 'empty',
      hasMore: false,
    };
  }
  const fetched = await fetchSection(
    db,
    provider,
    binding,
    section.id,
    1,
    PROVIDER_SECTION_PREVIEW_SIZE,
    settings,
    selection,
    signal,
  ).catch(async (error: unknown) => {
    if (signal?.aborted === true || isCancellationError(error)) throw error;
    const failure = {
      providerId: binding.providerId,
      operation: 'discover',
      error,
      ...(signal !== undefined ? { signal } : {}),
    } as const;
    noteProviderFailure(db, failure);
    await recordProviderFailure(db, failure);
    throw providerCallError(error, binding.providerId);
  });
  if (fetched === null) {
    throw createAppError({
      code: 'extensions.discover.section_unavailable',
      message: 'That Discover section is not available for this provider.',
    });
  }
  return {
    id: section.id,
    title: localizeSectionTitle(section.id, section.title),
    capability: section.capability,
    results: fetched.results,
    status: fetched.results.length > 0 ? 'ok' : 'empty',
    hasMore: fetched.hasMore,
  };
}

/**
 * One section's one-rail-page preview, its own query. Keyed separately from the
 * paged `section` query so a preview retry never refetches loaded pages.
 */
export async function fetchProviderSectionPreview(
  db: AppDrizzleDb,
  providerId: string,
  sectionId: string,
  signal?: AbortSignal,
  explicitContent = false,
): Promise<DiscoverSection> {
  const binding = listProviderBindings().find((entry) => entry.providerId === providerId);
  const section = binding?.sections.find((entry) => entry.id === sectionId);
  if (binding === undefined || section === undefined) {
    throw createAppError({
      code: 'extensions.discover.section_unavailable',
      message: 'That Discover section is not available for this provider.',
    });
  }
  const provider = await resolveInstalledProvider(db, providerId);
  if (provider === null) {
    throw createAppError({
      code: 'extensions.discover.provider_missing',
      message: 'This provider is not installed or is disabled.',
    });
  }
  return fetchSectionPreviewFor(db, provider, binding, section, signal, explicitContent);
}
