/** Which street each source is on, and in what order (provider store spec 8). */
import { normalizeLanguageTag, UNKNOWN_LANGUAGE_TAG, type ContentSelection } from '@app/shared';

import type { StoreSource } from './store-source.js';

const MAX_UNSPLIT_SHOPS = 12;
const BLOCK_KINDS = ['manga', 'manhwa', 'webtoon', 'comic', 'other'] as const;

interface StoreBlock {
  /** `null` for a street that is not split by type. */
  readonly kind: (typeof BLOCK_KINDS)[number] | null;
  readonly sources: readonly StoreSource[];
}

export interface StoreStreet {
  /** Base language of the street; `null` for "more languages". */
  readonly language: string | null;
  readonly blocks: readonly StoreBlock[];
}

interface StoreReader {
  readonly contentLanguages: ContentSelection;
  /** The app's own language. */
  readonly locale: string;
}

/** Regional variants share a street, so `pt` and `pt-BR` are one place. */
function baseLanguage(tag: string): string | undefined {
  const language = normalizeLanguageTag(tag)?.split('-')[0];
  return language === UNKNOWN_LANGUAGE_TAG ? undefined : language;
}

export function baseLanguages(tags: readonly string[]): string[] {
  const languages = tags.map(baseLanguage).filter((language) => language !== undefined);
  return [...new Set(languages)];
}

/** "Every language" names no favourite, so the app's language and English stand in. */
function streetLanguages({ contentLanguages, locale }: StoreReader): string[] {
  return baseLanguages(contentLanguages.kind === 'only' ? contentLanguages.tags : [locale, 'en']);
}

function rank(source: StoreSource): number {
  if (source.origin === 'bundled') return 0;
  if (source.installedVersion !== null) {
    const { state } = source;
    const settled =
      state.kind === 'installed' || (state.kind === 'stopped' && state.reason === 'disabled');
    return settled ? 2 : 1;
  }
  return source.isNew ? 3 : 4;
}

/** MangaDex, then needs attention, installed, new and the rest, each by name. */
function inOrder(sources: readonly StoreSource[], locale: string): StoreSource[] {
  const names = new Intl.Collator(locale, { numeric: true });
  return [...sources].sort(
    (a, b) => rank(a) - rank(b) || names.compare(a.name, b.name) || (a.id < b.id ? -1 : 1),
  );
}

function toBlocks(sources: readonly StoreSource[]): StoreBlock[] {
  const blocks = BLOCK_KINDS.map((kind) => ({
    kind,
    sources: sources.filter((source) => (source.kind ?? 'other') === kind),
  })).filter((block) => block.sources.length > 0);
  return sources.length > MAX_UNSPLIT_SHOPS && blocks.length > 1
    ? blocks
    : [{ kind: null, sources }];
}

/** The reader's languages first, then the rest. A source is on one street only. */
export function selectStreets(sources: readonly StoreSource[], reader: StoreReader): StoreStreet[] {
  const languages: readonly (string | null)[] = [...streetLanguages(reader), null];
  const streets = new Map<string | null, StoreSource[]>(
    languages.map((language) => [language, []]),
  );
  for (const source of sources) {
    const spoken = new Set<string | null>(baseLanguages(source.languages));
    const language =
      source.origin === 'bundled'
        ? languages[0]
        : languages.find((candidate) => spoken.has(candidate));
    streets.get(language ?? null)?.push(source);
  }
  return [...streets]
    .filter(([, shops]) => shops.length > 0)
    .map(([language, shops]) => ({ language, blocks: toBlocks(inOrder(shops, reader.locale)) }));
}

const USABLE: ReadonlySet<StoreSource['state']['kind']> = new Set([
  'installed',
  'available',
  'update',
]);

/** Other sources in the same language, to read from while this one does not respond. */
function selectAlternatives(
  source: StoreSource,
  sources: readonly StoreSource[],
  locale: string,
): StoreSource[] {
  const wanted = new Set(baseLanguages(source.languages));
  const usable = sources.filter(
    (other) =>
      other.id !== source.id &&
      USABLE.has(other.state.kind) &&
      // An update can hide that a source is broken too.
      other.notRespondingSince === null &&
      baseLanguages(other.languages).some((language) => wanted.has(language)),
  );
  return inOrder(usable, locale);
}

/** Where to go from a source that does not respond: a language it has, and a shop there. */
export function selectOthers(
  source: StoreSource,
  sources: readonly StoreSource[],
  locale: string,
): { readonly language: string; readonly first: StoreSource } | undefined {
  const usable = selectAlternatives(source, sources, locale).map((other) => ({
    other,
    spoken: new Set(baseLanguages(other.languages)),
  }));
  for (const language of baseLanguages(source.languages)) {
    const speakers = usable.filter(({ spoken }) => spoken.has(language));
    const first = (speakers.find(({ other }) => other.origin !== 'bundled') ?? speakers[0])?.other;
    if (first !== undefined) return { language, first };
  }
  return undefined;
}

/** One arch on the street: a language, or one type of a language with many shops. */
export interface StorePlace {
  /** Stable between visits, so the last one can be remembered. */
  readonly key: string;
  readonly language: string | null;
  readonly kind: StoreBlock['kind'];
  readonly sources: readonly StoreSource[];
  /** Where its first shop is, counted along the whole street. */
  readonly first: number;
}

/** The streets laid end to end, the way they are walked. */
export function selectPlaces(streets: readonly StoreStreet[]): StorePlace[] {
  let first = 0;
  return streets.flatMap(({ language, blocks }) =>
    blocks.map(({ kind, sources }) => {
      const place = {
        key: [language ?? 'more', kind].filter((part) => part !== null).join(':'),
        language,
        kind,
        sources,
        first,
      };
      first += sources.length;
      return place;
    }),
  );
}
