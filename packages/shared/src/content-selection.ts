/**
 * The atomic content-language choice (proposal §5): one value, never a list
 * plus flags that can disagree mid-write.
 *
 * An app choice is `only <languages>` or `all`. A provider override adds
 * `inherit`, which follows the app choice; it is never stored as a copy of it,
 * so changing the app choice still reaches an inheriting provider. `all` is a
 * discriminant, never an empty list, a missing value or an invented BCP-47 tag:
 * `und` stays the explicit unknown-language sentinel and is not "all".
 *
 * Every parse is total: malformed input returns `undefined` and the caller
 * chooses the fallback, mirroring the language-tag codec.
 *
 * The legacy reads below exist only for data written before this shape. They
 * are read adapters: the app writes the new field and keeps a legacy array
 * projection only while that projection is lossless for an older client.
 */

import { z } from 'zod';

import {
  contentLanguageMatches,
  MAX_CONTENT_LANGUAGES,
  MAX_LANGUAGE_TAG_LENGTH,
  normalizeContentLanguages,
  normalizeDeclaredLanguages,
  normalizeLanguageTag,
} from './language-tags.js';
import { createAppError, type AppError } from './result.js';

/** Only these content languages, in the user's priority order. */
export interface ContentSelectionOnly {
  readonly kind: 'only';
  readonly tags: readonly string[];
}

/** Every verified translation, including ones a source adds later. */
export interface ContentSelectionAll {
  readonly kind: 'all';
}

export type ContentSelection = ContentSelectionOnly | ContentSelectionAll;

/** A provider override follows the app choice instead of pinning its own list. */
export interface ContentSelectionInherit {
  readonly kind: 'inherit';
}

export type ProviderContentSelection = ContentSelectionInherit | ContentSelection;

export const ALL_CONTENT_LANGUAGES: ContentSelectionAll = { kind: 'all' };

export const INHERIT_CONTENT_SELECTION: ContentSelectionInherit = { kind: 'inherit' };

const CONTENT_SELECTION_MESSAGE =
  'Content selection must be all languages or a non-empty list of language codes.';
const PROVIDER_CONTENT_SELECTION_MESSAGE =
  'Provider content selection must inherit, be all languages, or be a non-empty list of language codes.';

/** `only <languages>` from an ordered list, or `undefined` when the list has no usable tag. */
export function onlyContentLanguages(raw: readonly unknown[]): ContentSelectionOnly | undefined {
  const tags = normalizeContentLanguages(raw);
  return tags.length === 0 ? undefined : { kind: 'only', tags };
}

/**
 * Parses the stored app value. An explicit `all` wins; `only` canonicalizes,
 * deduplicates, bounds and requires at least one tag.
 */
export function parseContentSelection(raw: unknown): ContentSelection | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const record = raw as { readonly kind?: unknown; readonly tags?: unknown };
  if (record.kind === 'all') return ALL_CONTENT_LANGUAGES;
  if (record.kind !== 'only' || !Array.isArray(record.tags)) return undefined;
  return onlyContentLanguages(record.tags);
}

/** Parses a stored provider override, where `inherit` is the "no override" value. */
export function parseProviderContentSelection(raw: unknown): ProviderContentSelection | undefined {
  if (typeof raw === 'object' && raw !== null && (raw as { kind?: unknown }).kind === 'inherit') {
    return INHERIT_CONTENT_SELECTION;
  }
  return parseContentSelection(raw);
}

/**
 * Strict backup-document parsing: same canonical result as the live parsers, but
 * malformed or oversized entries are refused instead of silently dropped or
 * truncated. The backup codec uses this so a v5 file cannot carry a partial
 * selection that the live adapter would quietly narrow.
 */
function strictSelectionTags(raw: unknown): boolean {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_CONTENT_LANGUAGES) return false;
  for (const entry of raw) {
    if (typeof entry !== 'string' || entry.length > MAX_LANGUAGE_TAG_LENGTH) return false;
    if (normalizeLanguageTag(entry) === undefined) return false;
  }
  return true;
}

export function parseStrictContentSelection(raw: unknown): ContentSelection | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const record = raw as { readonly kind?: unknown; readonly tags?: unknown };
  if (record.kind === 'all') return ALL_CONTENT_LANGUAGES;
  if (record.kind !== 'only' || !strictSelectionTags(record.tags)) return undefined;
  return parseContentSelection(raw);
}

export function parseStrictProviderContentSelection(
  raw: unknown,
): ProviderContentSelection | undefined {
  if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
    if ((raw as { readonly kind?: unknown }).kind === 'inherit') {
      return INHERIT_CONTENT_SELECTION;
    }
  }
  return parseStrictContentSelection(raw);
}

/**
 * Reads the stored provider settings record through one canonical adapter: the
 * atomic `contentSelection` key wins, and a pre-S8 `preferredLanguages` array is
 * read as the `only` selection it meant. Shared by live settings reads, export
 * and backup restore so none of them hand-rolls the legacy rule.
 */
export function storedProviderContentSelection(
  record: Readonly<Record<string, unknown>>,
): ProviderContentSelection | undefined {
  return (
    parseProviderContentSelection(record['contentSelection']) ??
    legacyContentSelection(record['preferredLanguages'])
  );
}

/** The SQL/window filter for a selection: `undefined` means every language. */
export function contentSelectionLanguages(
  selection: ContentSelection,
): readonly string[] | undefined {
  return selection.kind === 'all' ? undefined : selection.tags;
}

const LEGACY_LANGUAGE_LIST_PATTERN = /^[a-z]{2}(?:-[A-Z]{2})?$/;

/**
 * A pre-S8 `preferredLanguages` array as the selection it really meant. Both
 * the app blob and a provider record used the same array shape. An empty or
 * wholly malformed list is absent, not "all".
 */
export function legacyContentSelection(raw: unknown): ContentSelection | undefined {
  if (!Array.isArray(raw)) return undefined;
  return onlyContentLanguages(raw);
}

/**
 * The legacy array projection of a selection, present only when it is lossless:
 * an explicit `only` list whose every canonical tag is also a legal legacy code.
 * `all` has no lossless array form (an empty or English list would lie).
 */
export function legacyLanguageProjection(
  selection: ContentSelection,
): readonly string[] | undefined {
  if (selection.kind === 'all') return undefined;
  if (selection.tags.length === 0) return undefined;
  return selection.tags.every((tag) => LEGACY_LANGUAGE_LIST_PATTERN.test(tag))
    ? [...selection.tags]
    : undefined;
}

export interface ContentSelectionResolutionInput {
  /** The app-wide choice (`app_settings.contentLanguages`). */
  readonly app: ContentSelection;
  /** A provider's stored override, if any. Absent means inherit. */
  readonly override?: ProviderContentSelection | undefined;
  /** One title's own chapter languages, if chosen. It wins over the source and the app. */
  readonly title?: ContentSelection | undefined;
  /** Languages the provider/manifest declares; empty means "unknown, do not narrow". */
  readonly declaredLanguages?: readonly string[] | undefined;
  /**
   * A temporary explicit search language filter (proposal §5 precedence). It
   * applies only to the search query being resolved and is never persisted.
   */
  readonly searchLanguage?: string | undefined;
}

export interface ContentSelectionResolution {
  /** The winning selection with `inherit` already collapsed. */
  readonly selection: ContentSelection;
  /** Where the winning value came from, for settings copy and diagnostics. */
  readonly source: 'app' | 'provider' | 'title' | 'search';
  /**
   * The effective filter: `undefined` means every language (`all`), an empty
   * list means the explicit choice has no overlap with the source.
   */
  readonly languages: readonly string[] | undefined;
  /** True only for `only` with a known declared set and no overlap at all. */
  readonly noMatch: boolean;
  /** The normalized declared options, for a no-match message. */
  readonly available: readonly string[];
}

function scriptSubtag(tag: string): string | undefined {
  const script = tag.split('-')[1];
  return script !== undefined && /^[A-Za-z]{4}$/.test(script) ? script.toLowerCase() : undefined;
}

function declaredLanguageMatches(declared: string, requested: string): boolean {
  const requestedScript = scriptSubtag(requested);
  // A script-specific choice (`zh-Hans`) needs a declaration with that script:
  // a base or region tag (`zh`, `zh-TW`) does not promise the script, and sending
  // a script wire code to a source that validates region-only codes is invalid.
  if (requestedScript !== undefined) {
    return (
      scriptSubtag(declared) === requestedScript &&
      declared.split('-')[0] === requested.split('-')[0]
    );
  }
  // Symmetric base-language overlap: a source declaring `pt` covers `pt-BR`, and
  // a user asking for `pt-BR` still sees a source that only declares `pt`.
  return contentLanguageMatches(declared, requested) || contentLanguageMatches(requested, declared);
}

/**
 * One resolution used by every consumer (proposal §5 precedence): a title's own
 * choice wins, then a provider's explicit override, otherwise the app choice. The temporary search filter
 * is applied by the search surface on top of this result, never inside it.
 */
export function resolveContentSelection(
  input: ContentSelectionResolutionInput,
): ContentSelectionResolution {
  const searchChoice = onlyContentLanguages(
    input.searchLanguage === undefined ? [] : [input.searchLanguage],
  );
  const providerChoice =
    input.override !== undefined && input.override.kind !== 'inherit' ? input.override : undefined;
  const selection = searchChoice ?? input.title ?? providerChoice ?? input.app;
  const source: ContentSelectionResolution['source'] =
    searchChoice !== undefined
      ? 'search'
      : input.title !== undefined
        ? 'title'
        : providerChoice !== undefined
          ? 'provider'
          : 'app';
  const available = normalizeDeclaredLanguages(input.declaredLanguages ?? []);
  if (selection.kind === 'all') {
    return { selection, source, languages: undefined, noMatch: false, available };
  }
  if (available.length === 0) {
    return { selection, source, languages: selection.tags, noMatch: false, available };
  }
  const chosen = selection.tags.filter((tag) =>
    available.some((declared) => declaredLanguageMatches(declared, tag)),
  );
  // Filters carry at most MAX_CONTENT_LANGUAGES tags, so added variants only use the room
  // left by the user's own choices and never push one of them out.
  let room = MAX_CONTENT_LANGUAGES - chosen.length;
  const effective = new Set<string>();
  for (const tag of chosen) {
    effective.add(tag);
    // Sources that distinguish a base code from its variants need each code
    // on the wire. Keep the original choice intact for storage and precedence.
    if (!tag.includes('-') && available.includes(tag)) {
      for (const declared of available) {
        if (!contentLanguageMatches(tag, declared) || effective.has(declared)) continue;
        if (!chosen.includes(declared)) {
          if (room <= 0) continue;
          room -= 1;
        }
        effective.add(declared);
      }
    }
  }
  const languages = [...effective];
  if (languages.length === 0) {
    return { selection, source, languages: [], noMatch: true, available };
  }
  return { selection, source, languages, noMatch: false, available };
}

/** The typed refusal a provider call returns when the explicit choice has no declared match. */
export const CONTENT_SELECTION_NO_MATCH_CODE = 'provider.content.no_match' as const;

export function isContentSelectionNoMatch(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { readonly code?: unknown }).code === CONTENT_SELECTION_NO_MATCH_CODE
  );
}

export function contentSelectionNoMatchError(
  input: {
    readonly providerId?: string;
    readonly available?: readonly string[];
  } = {},
): AppError {
  return createAppError({
    code: CONTENT_SELECTION_NO_MATCH_CODE,
    message: 'No content matches the selected content languages on this source.',
    retryable: false,
    ...(input.providerId !== undefined ? { providerId: input.providerId } : {}),
    details: { available: (input.available ?? []).join(',') },
  });
}

export interface ProviderCallSelection {
  /**
   * The effective selection a provider consumes: the winning choice narrowed to
   * the source's declared languages (ordered, deduplicated). `noMatch` keeps the
   * original explicit choice so the wiring stays inspectable, while callers stop
   * before any language-dependent request.
   */
  readonly contentSelection: ContentSelection;
  /** The full resolution: winning selection, source, effective filter and available options. */
  readonly resolution: ContentSelectionResolution;
}

/**
 * The provider-call half of the one resolution function: resolve the app choice
 * with a provider override and declared source languages, then give providers a
 * selection they can pass through unchanged to v2 language modes.
 */
export function resolveProviderCallSelection(
  input: ContentSelectionResolutionInput,
): ProviderCallSelection {
  const resolution = resolveContentSelection(input);
  if (resolution.selection.kind === 'all') {
    return { contentSelection: ALL_CONTENT_LANGUAGES, resolution };
  }
  if (resolution.noMatch) {
    return { contentSelection: resolution.selection, resolution };
  }
  const languages = resolution.languages ?? resolution.selection.tags;
  return {
    contentSelection:
      languages === resolution.selection.tags
        ? resolution.selection
        : { kind: 'only', tags: [...languages] },
    resolution,
  };
}

/**
 * Whether a stored chapter language is reachable by a resolved filter. Mirrors
 * `contentLanguageMatches`: a base tag covers its script/region variants, a
 * specific tag covers only itself, and `und` matches only `und`.
 */
export function chapterLanguageAllowed(
  languages: readonly string[] | undefined,
  chapterLanguage: string,
): boolean {
  if (languages === undefined) return true;
  return languages.some((tag) => contentLanguageMatches(tag, chapterLanguage));
}

/** Canonical token for a content selection (order preserved). */
export function contentSelectionKey(selection: ContentSelection): string {
  return selection.kind === 'all' ? 'all' : `only:${selection.tags.join(',')}`;
}

/**
 * Stable key for the winning effective selection: where it came from and the
 * canonical effective tags. Query keys include it so changing content
 * languages, a provider override or the temporary search filter cannot serve a
 * cached answer computed under another selection.
 */
export function contentSelectionResolutionKey(
  resolution: ContentSelectionResolution | undefined,
): string {
  if (resolution === undefined) return 'unresolved';
  if (resolution.selection.kind === 'all') return `${resolution.source}:all`;
  if (resolution.noMatch) {
    return `${resolution.source}:nomatch:${resolution.selection.tags.join(',')}`;
  }
  return `${resolution.source}:only:${(resolution.languages ?? resolution.selection.tags).join(',')}`;
}

/** Structural equality for a selection or override (order included). */
export function contentSelectionsEqual(
  a: ContentSelection | ProviderContentSelection,
  b: ContentSelection | ProviderContentSelection,
): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind !== 'only' || b.kind !== 'only') return true;
  return a.tags.length === b.tags.length && a.tags.every((tag, index) => tag === b.tags[index]);
}

/** The app setting: `{kind:'all'}` or `{kind:'only',tags:[...]}`. */
export const contentSelectionSchema = z.unknown().transform((value, context) => {
  const parsed = parseContentSelection(value);
  if (parsed === undefined) {
    context.addIssue({ code: 'custom', message: CONTENT_SELECTION_MESSAGE });
    return z.NEVER;
  }
  return parsed;
});

/** The provider setting: `inherit`, `all` or `only <languages>`. */
export const providerContentSelectionSchema = z.unknown().transform((value, context) => {
  const parsed = parseProviderContentSelection(value);
  if (parsed === undefined) {
    context.addIssue({ code: 'custom', message: PROVIDER_CONTENT_SELECTION_MESSAGE });
    return z.NEVER;
  }
  return parsed;
});
