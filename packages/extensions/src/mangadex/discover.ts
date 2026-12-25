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
  // A wide window has room for these too; a narrow one shows the first six.
  genre('genre-comedy', 'Comedy', '4d32cc48-9f00-4cca-9b5a-a839f0764984'),
  genre('genre-drama', 'Drama', 'b9af3a63-f058-46de-a9a0-e0c13906197a'),
  genre('genre-adventure', 'Adventure', '87cc87cd-a395-47af-b27a-93258283bbc6'),
  genre('genre-mystery', 'Mystery', 'ee968100-4191-4968-93d3-f82d72be7e46'),
  genre('genre-sci-fi', 'Sci-fi', '256c8bd9-4904-4360-bf4f-508a76d67183'),
  genre('genre-psychological', 'Psychological', '3b60b75c-a2d7-4860-ab56-05f391bb889c'),
];
