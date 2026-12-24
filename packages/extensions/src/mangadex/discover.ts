import type { ProviderCapabilityKey } from '@app/shared';

export interface MangadexSectionDefinition {
  readonly id: string;
  readonly title: string;
  readonly capability: ProviderCapabilityKey;
  /** The provider browse method that serves this section. */
  readonly browse:
    | 'browseLatest'
    | 'browsePopular'
    | 'browseTrending'
    | 'browseRecent'
    | 'browseTopRated'
    | 'browseSpanishWebtoons'
    | 'browseNewSpanishWebtoons'
    | 'browseFinished'
    | 'browseGenre';
  /** Base language the section is curated for; absent means every selection. */
  readonly requiresLanguage?: string;
  /** The source's own id for the genre a `browseGenre` section lists. */
  readonly tagId?: string;
  /** Only the phone's Discover has a place for it (DESIGN.md §7.4.1); others never ask for it. */
  readonly phoneOnly?: true;
  /** The source picks each page's length, so a page is never cut to the size asked for. */
  readonly ownPageSize?: true;
}

/** Only sections the provider's declared capabilities can serve. */
export const MANGADEX_SECTION_DEFINITIONS: readonly MangadexSectionDefinition[] = [
  {
    id: 'latest',
    title: 'Latest updates',
    capability: 'discovery.latest',
    browse: 'browseLatest',
  },
  {
    id: 'trending',
    title: 'Trending this month',
    capability: 'discovery.browse',
    browse: 'browseTrending',
  },
  {
    id: 'popular',
    title: 'Popular',
    capability: 'discovery.popular',
    browse: 'browsePopular',
  },
  {
    id: 'recent',
    title: 'Recently added',
    capability: 'discovery.browse',
    browse: 'browseRecent',
  },
  {
    id: 'top-rated',
    title: 'Top rated',
    capability: 'discovery.browse',
    browse: 'browseTopRated',
  },
  {
    id: 'spanish-webtoons',
    title: 'Spanish webtoons',
    capability: 'discovery.browse',
    browse: 'browseSpanishWebtoons',
    requiresLanguage: 'es',
  },
  {
    id: 'spanish-webtoons-new',
    title: 'New Spanish webtoons',
    capability: 'discovery.browse',
    browse: 'browseNewSpanishWebtoons',
    requiresLanguage: 'es',
  },
  {
    id: 'finished',
    title: 'Finished: read in one go',
    capability: 'discovery.browse',
    browse: 'browseFinished',
    phoneOnly: true,
    ownPageSize: true,
  },
];

function genre(id: string, title: string, tagId: string): MangadexSectionDefinition {
  return { id, title, capability: 'discovery.browse', browse: 'browseGenre', tagId };
}

/** The genres Discover offers as tiles; the ids are MangaDex's reviewed tag ids. */
export const MANGADEX_GENRES: readonly MangadexSectionDefinition[] = [
  genre('genre-action', 'Action', '391b0423-d847-456f-aff0-8b0cfc03066b'),
  genre('genre-romance', 'Romance', '423e2eae-a7a2-4a8b-ac03-a8351462d71d'),
  genre('genre-horror', 'Horror', 'cdad7e68-1419-41dd-bdce-27753074a640'),
  genre('genre-slice-of-life', 'Slice of life', 'e5301a23-ebd9-49dd-a0cb-2add944c7fe9'),
  genre('genre-fantasy', 'Fantasy', 'cdc58593-87dd-415e-bbc0-2ec27bf404cc'),
  genre('genre-sports', 'Sports', '69964a64-2f90-4d33-beeb-f3ed2875eb4c'),
];
