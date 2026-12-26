/**
 * One language-tag codec shared by UI locale negotiation (S3), content
 * preferences (proposal §5) and recipe/provider values (S8).
 *
 * The app stores canonical BCP-47-shaped codes, never display names and never
 * the raw upstream spelling. A provider that means something other than what a
 * code says (`es-la` is Spanish (Laos) to the region rule, not Latin American
 * Spanish) declares its own aliases in its recipe document or provider code; the
 * app-wide codec keeps no provider table. `und` is the explicit unknown sentinel
 * and is never treated as English or as "all languages".
 *
 * The accepted shape is deliberately narrow: language, optional script, optional
 * region and up to two variants. That covers every content language a manga
 * source names, and it means the codec is pure and throw-free — no exception from
 * `Intl` decides whether a value is persisted.
 */

/** The explicit unknown-language sentinel. It is a real tag, not a missing value. */
export const UNKNOWN_LANGUAGE_TAG = 'und';

/** Longest accepted tag: `zh-Hant-TW` and similar fit well inside this. */
export const MAX_LANGUAGE_TAG_LENGTH = 35;

/** Most content languages one selection or filter may carry. */
export const MAX_CONTENT_LANGUAGES = 32;

/**
 * Upstream tag (compared case-insensitively) to the code it really means.
 * Applied before canonicalization, so a provider alias can correct a code whose
 * BCP-47 reading differs from the source's meaning.
 */
export type LanguageAliases = Readonly<Record<string, string>>;

const UNKNOWN_SPELLINGS = new Set(['und', 'unknown']);
const LANGUAGE_SUBTAG = /^[A-Za-z]{2,3}$/;
const SCRIPT_SUBTAG = /^[A-Za-z]{4}$/;
const REGION_SUBTAG = /^(?:[A-Za-z]{2}|[0-9]{3})$/;
const VARIANT_SUBTAG = /^(?:[A-Za-z0-9]{5,8}|[0-9][A-Za-z0-9]{3})$/;

interface ParsedTag {
  readonly language: string;
  readonly script?: string;
  readonly region?: string;
  readonly variants: readonly string[];
}

function isVariantOrLater(parts: readonly string[], index: number): boolean {
  return parts.slice(index).every((part) => VARIANT_SUBTAG.test(part));
}

/** Parses the narrow shape, or returns `undefined` without throwing. */
function parseTag(value: string): ParsedTag | undefined {
  if (value.length === 0 || value.length > MAX_LANGUAGE_TAG_LENGTH) return undefined;
  const parts = value.split('-');
  if (parts.some((part) => part.length === 0)) return undefined;
  const language = parts[0];
  if (language === undefined || !LANGUAGE_SUBTAG.test(language)) return undefined;
  let index = 1;
  let script: string | undefined;
  let region: string | undefined;
  const next = parts[index];
  if (next !== undefined && SCRIPT_SUBTAG.test(next)) {
    script = next;
    index += 1;
  }
  const maybeRegion = parts[index];
  if (maybeRegion !== undefined && REGION_SUBTAG.test(maybeRegion)) {
    region = maybeRegion;
    index += 1;
  }
  const variants = parts.slice(index);
  if (variants.length > 2) return undefined;
  if (!isVariantOrLater(parts, index)) return undefined;
  return {
    language: language.toLowerCase(),
    ...(script !== undefined ? { script: capitalize(script) } : {}),
    ...(region !== undefined ? { region: region.toUpperCase() } : {}),
    variants: variants.map((variant) => variant.toLowerCase()),
  };
}

function capitalize(value: string): string {
  return `${value.slice(0, 1).toUpperCase()}${value.slice(1).toLowerCase()}`;
}

function formatTag(tag: ParsedTag): string {
  return [
    tag.language,
    ...(tag.script !== undefined ? [tag.script] : []),
    ...(tag.region !== undefined ? [tag.region] : []),
    ...tag.variants,
  ].join('-');
}

function aliasFor(raw: string, aliases: LanguageAliases | undefined): string | undefined {
  if (aliases === undefined) return undefined;
  const direct = aliases[raw];
  if (typeof direct === 'string') return direct;
  const lowered = raw.toLowerCase();
  for (const [key, value] of Object.entries(aliases)) {
    if (key.toLowerCase() === lowered && typeof value === 'string') return value;
  }
  return undefined;
}

/**
 * Canonicalizes one tag, or returns `undefined` for a malformed, oversized or
 * unsupported value. `unknown` becomes `und`, and a missing value stays missing
 * so the caller chooses the fallback. An alias is applied first.
 */
export function normalizeLanguageTag(raw: unknown, aliases?: LanguageAliases): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_LANGUAGE_TAG_LENGTH) return undefined;
  if (UNKNOWN_SPELLINGS.has(trimmed.toLowerCase())) return UNKNOWN_LANGUAGE_TAG;
  const aliased = aliasFor(trimmed, aliases) ?? trimmed;
  const parsed = parseTag(aliased);
  return parsed === undefined ? undefined : formatTag(parsed);
}

/**
 * The persisted chapter/provider language: canonical when possible, `und` when
 * the source did not say. Never invents a language from a title or a number.
 */
export function normalizeChapterLanguage(raw: unknown, aliases?: LanguageAliases): string {
  return normalizeLanguageTag(raw, aliases) ?? UNKNOWN_LANGUAGE_TAG;
}

/** Whether a value is already a canonical code (including `und`). */
export function isLanguageTag(value: unknown): value is string {
  return typeof value === 'string' && normalizeLanguageTag(value) === value;
}

/**
 * Normalizes an ordered selection or filter: canonical tags, deduplicated,
 * bounded, and with malformed entries dropped rather than reinterpreted. Order
 * is preserved because it is a priority order.
 */
export function normalizeContentLanguages(
  raw: readonly unknown[],
  options: {
    readonly aliases?: LanguageAliases;
    readonly max?: number;
  } = {},
): string[] {
  const max = options.max ?? MAX_CONTENT_LANGUAGES;
  const out: string[] = [];
  for (const entry of raw) {
    if (out.length >= max) break;
    const tag = normalizeLanguageTag(entry, options.aliases);
    if (tag === undefined || out.includes(tag)) continue;
    out.push(tag);
  }
  return out;
}

/**
 * The languages a source declares or a title has saved. Unlike a selection they are not bounded:
 * dropping one would report "no chapters" for a language the source does have.
 */
export function normalizeDeclaredLanguages(raw: readonly unknown[]): string[] {
  return normalizeContentLanguages(raw, { max: Number.POSITIVE_INFINITY });
}

/**
 * The one canonical non-unknown language a source declares when it declares
 * exactly one; `undefined` for multi-language sources, empty declarations, or
 * sources whose only declared language is `und`.
 */
export function singleDeclaredLanguage(
  declared: readonly unknown[] | undefined,
): string | undefined {
  if (declared === undefined) return undefined;
  const languages = normalizeDeclaredLanguages(declared);
  if (languages.length !== 1) return undefined;
  const [only] = languages;
  return only === undefined || only === UNKNOWN_LANGUAGE_TAG ? undefined : only;
}

/**
 * Resolves a chapter's language against a single-language source fallback:
 * keeps any explicit canonical non-`und` chapter language, and inherits the
 * source's single declared language when the chapter's language is absent or
 * `und`. Multi-language sources leave missing/`und` chapters as `und`.
 */
export function resolveChapterLanguage(
  raw: unknown,
  options: {
    readonly aliases?: LanguageAliases | undefined;
    readonly declaredLanguages?: readonly unknown[] | undefined;
  } = {},
): string {
  const normalized = normalizeChapterLanguage(raw, options.aliases);
  if (normalized !== UNKNOWN_LANGUAGE_TAG) return normalized;
  return singleDeclaredLanguage(options.declaredLanguages) ?? UNKNOWN_LANGUAGE_TAG;
}

/**
 * A filter tag matches itself and its script/region variants (`pt` matches
 * `pt-BR`), never a different base language. A specific tag (`pt-BR`) matches
 * only itself. `und` matches only `und`, so unknown sources are not hidden by an
 * English filter.
 */
export function contentLanguageMatches(filter: string, candidate: string): boolean {
  if (filter === candidate) return true;
  if (filter === UNKNOWN_LANGUAGE_TAG || candidate === UNKNOWN_LANGUAGE_TAG) return false;
  const filterBase = filter.split('-')[0];
  const candidateBase = candidate.split('-')[0];
  if (filterBase !== candidateBase) return false;
  return filter === filterBase;
}

/** Whether a candidate language is allowed by an ordered filter list. */
export function contentLanguageAllowed(filter: readonly string[], candidate: string): boolean {
  return filter.some((entry) => contentLanguageMatches(entry, candidate));
}

/**
 * Which language a chapter opens in, and is named in, when it has several: the chosen languages in
 * their own order. With every language showing, it is the app's, then English.
 */
export function releaseLanguageOrder(
  chosen: readonly string[] | undefined,
  appLanguage: string,
): readonly string[] {
  return chosen ?? normalizeContentLanguages([appLanguage, appLanguage.split('-')[0], 'en']);
}

/** A language's place in a priority order, by its exact tag, then its base; unlisted ones are last. */
export function languageRank(tag: string, order: readonly string[]): number {
  const exact = order.indexOf(tag);
  if (exact !== -1) return exact;
  const base = order.indexOf(tag.split('-')[0]!);
  return base === -1 ? order.length : base;
}
