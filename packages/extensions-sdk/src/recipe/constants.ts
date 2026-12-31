/**
 * Latest recipe document format. It is discriminated by `schemaVersion`: a v1
 * document keeps executing through the v1 path with identical results, and a v2
 * document uses the declared operation grants and language modes.
 */
export const RECIPE_SCHEMA_VERSION = 2;
/** The frozen first recipe format. Old documents keep validating unchanged. */
export const RECIPE_SCHEMA_VERSION_V1 = 1;
export const RECIPE_SUPPORTED_SCHEMA_VERSIONS = [
  RECIPE_SCHEMA_VERSION_V1,
  RECIPE_SCHEMA_VERSION,
] as const;

/**
 * Version of the shipped interpreter. It is part of the worker cache key and the
 * RPC handshake: a worker built for another interpreter version must not run a
 * job, even when the recipe digest matches. Version 2 accepts v1 and v2
 * documents; the v1 path itself is unchanged.
 */
export const RECIPE_ENGINE_VERSION = 2;

/** Version of the worker message envelope (`recipe/rpc.ts`). Additions stay optional. */
export const RECIPE_RPC_VERSION = 1;

/** Browse operation kinds (v2-only). */
export const RECIPE_BROWSE_OPERATIONS = [
  'browseLatest',
  'browsePopular',
  'browseTrending',
  'browseRecent',
  'browseTopRated',
  'browseFinished',
  'browseGenre',
] as const;
export type RecipeBrowseOperationName = (typeof RECIPE_BROWSE_OPERATIONS)[number];

/** Discover section declarations that reference the browse operation kinds. */
export const RECIPE_SECTIONS = [
  'latest',
  'popular',
  'trending',
  'recent',
  'topRated',
  'finished',
] as const;
export type RecipeSectionName = (typeof RECIPE_SECTIONS)[number];

/** Operations a recipe may declare. */
export const RECIPE_OPERATIONS = [
  'search',
  'detail',
  'chapters',
  'pages',
  ...RECIPE_BROWSE_OPERATIONS,
] as const;
export type RecipeOperationName = (typeof RECIPE_OPERATIONS)[number];

/** Whether an operation is one of the v2 browse operations. */
export function isRecipeBrowseOperation(
  operation: RecipeOperationName,
): operation is RecipeBrowseOperationName {
  return (RECIPE_BROWSE_OPERATIONS as readonly string[]).includes(operation);
}

/** Operations whose result is a search-shaped list (`items`, optional `hasMore`). */
export function isRecipeSearchShapedOperation(
  operation: RecipeOperationName,
): operation is 'search' | RecipeBrowseOperationName {
  return operation === 'search' || isRecipeBrowseOperation(operation);
}

/**
 * How one v2 operation consumes the resolved content-language selection
 * (proposal §5 "Operation choices", §S9):
 *
 * - `none` sends no language parameter and applies no local filter.
 * - `one` sends exactly one source wire code; it cannot express `all`.
 * - `repeated` sends one repeated query value per selected language, bounded.
 * - `full-feed` omits the parameter for a documented full feed and filters
 *   mapped chapters locally by their language.
 */
export const RECIPE_LANGUAGE_MODES = ['none', 'one', 'repeated', 'full-feed'] as const;
export type RecipeLanguageMode = (typeof RECIPE_LANGUAGE_MODES)[number];

/** Why a paged chapter feed did not complete in one job. */
export const RECIPE_CHAPTER_FEED_REASONS = [
  'page-limit',
  'row-limit',
  'no-progress',
  'partial',
  'cancelled',
  'continuation-too-long',
] as const;
export type RecipeChapterFeedReason = (typeof RECIPE_CHAPTER_FEED_REASONS)[number];

/**
 * The frozen v1 transform set. A v1 document still accepts only these names
 * and the same closed shapes; new grammar is v2-only.
 */
export const RECIPE_TRANSFORMS_V1 = [
  'trim',
  'absolute-url',
  'number',
  'date-iso',
  'strip-html',
  'decode-entities',
] as const;
export type RecipeTransformNameV1 = (typeof RECIPE_TRANSFORMS_V1)[number];

/**
 * The v2 closed transform set. A recipe names one of these (or a bounded
 * descriptor for a parameterized one); it never carries code, a regex or an
 * expression. Adding a name is a schema change, not a recipe change.
 */
export const RECIPE_TRANSFORMS = [
  ...RECIPE_TRANSFORMS_V1,
  'path-segment',
  'split',
  'replace',
  'base64',
  'base64-decode',
] as const;
export type RecipeTransformName = (typeof RECIPE_TRANSFORMS)[number];

/** Transform names that never take parameters and may be written as a string. */
export const RECIPE_TRANSFORM_STRING_NAMES_V2 = [
  ...RECIPE_TRANSFORMS_V1,
  'path-segment',
  'base64',
  'base64-decode',
] as const;
export type RecipeTransformStringNameV2 = (typeof RECIPE_TRANSFORM_STRING_NAMES_V2)[number];

/** Response formats a recipe operation can select from. */
export const RECIPE_RESPONSE_FORMATS = ['json', 'html'] as const;
export type RecipeResponseFormat = (typeof RECIPE_RESPONSE_FORMATS)[number];

/** Params a request template can substitute. */
export const RECIPE_PARAM_TYPES = ['string', 'integer', 'boolean'] as const;
export type RecipeParamType = (typeof RECIPE_PARAM_TYPES)[number];

/**
 * Request headers a recipe may set. Everything else (cookies, authorization,
 * host and forwarding headers) is refused: the transport owns those.
 * `x-requested-with` is restricted to `XMLHttpRequest` for reviewed AJAX endpoints.
 */
export const RECIPE_ALLOWED_HEADERS = [
  'accept',
  'accept-language',
  'user-agent',
  'x-requested-with',
] as const;
export type RecipeAllowedHeader = (typeof RECIPE_ALLOWED_HEADERS)[number];

/**
 * Methods a v2 operation may declare. Desktop main enforces declared GET/HEAD/POST;
 * web and the gateway enforce reviewed GET and reviewed form/json POST (HEAD and
 * GraphQL remain desktop-only).
 */
export const RECIPE_REQUEST_METHODS = ['GET', 'HEAD', 'POST'] as const;
export type RecipeRequestMethod = (typeof RECIPE_REQUEST_METHODS)[number];

/**
 * Context headers the host may derive from a trusted source. A recipe names one
 * of these; it never supplies a literal value. `referer` uses the reviewed
 * source URL without query/fragment, `origin` the validated target origin and
 * `user-agent` the host-owned truthful identity.
 */
export const RECIPE_CONTEXT_HEADERS = ['referer', 'origin', 'user-agent'] as const;
export type RecipeContextHeader = (typeof RECIPE_CONTEXT_HEADERS)[number];

/** POST body kinds; the content type is derived from the kind, never caller-chosen. */
export const RECIPE_BODY_KINDS = ['form', 'json', 'graphql'] as const;
export type RecipeBodyKind = (typeof RECIPE_BODY_KINDS)[number];

/** Request content types main permits for declared bodied operations. */
export const RECIPE_REQUEST_CONTENT_TYPES = [
  'application/x-www-form-urlencoded',
  'application/json',
] as const;
export type RecipeRequestContentType = (typeof RECIPE_REQUEST_CONTENT_TYPES)[number];

export const RECIPE_BODY_CONTENT_TYPES: Readonly<Record<RecipeBodyKind, RecipeRequestContentType>> =
  {
    form: 'application/x-www-form-urlencoded',
    json: 'application/json',
    graphql: 'application/json',
  };

/** Fields a v2 `search` operation's `clientFilter` may match against. */
export const RECIPE_CLIENT_FILTER_FIELDS = ['title', 'altTitles', 'description'] as const;
export type RecipeClientFilterField = (typeof RECIPE_CLIENT_FILTER_FIELDS)[number];

/** Match strategies a v2 `search` operation's `clientFilter` supports. */
export const RECIPE_CLIENT_FILTER_MATCH_MODES = ['tokens', 'contains'] as const;
export type RecipeClientFilterMatchMode = (typeof RECIPE_CLIENT_FILTER_MATCH_MODES)[number];

/** Default TTL (ms) for an in-memory client-filtered static catalog index. */
export const RECIPE_CLIENT_FILTER_DEFAULT_CACHE_TTL_MS = 5 * 60_000;
/** Minimum TTL (ms) a recipe may declare for a client-filtered catalog cache (0 disables caching). */
export const RECIPE_CLIENT_FILTER_MIN_CACHE_TTL_MS = 0;
/** Maximum TTL (ms) a recipe may declare for a client-filtered catalog cache. */
export const RECIPE_CLIENT_FILTER_MAX_CACHE_TTL_MS = 15 * 60_000;
/** Default page size for local pagination over client-filtered search results. */
export const RECIPE_CLIENT_FILTER_DEFAULT_LIMIT = 20;

/**
 * Hard bounds. Parsing and selection are pure and synchronous; the host runs
 * the engine off the UI thread (a worker or the Electron data process), and
 * every bound below keeps one operation's work small enough to stay responsive.
 */
export const RECIPE_LIMITS = {
  /** Serialized recipe documents larger than this are rejected before parsing. */
  documentBytes: 64 * 1024,
  /** A response body larger than this is not parsed at all. */
  responseBytes: 4 * 1024 * 1024,
  /** Items a browse/search operation may return. More means the recipe selected wrong. */
  items: 250,
  /** Items a static catalog index (`clientFilter` search) may parse before local filtering. */
  catalogItems: 5_000,
  /** Alternate titles a single catalog item may index for `clientFilter` matching. */
  catalogAltTitles: 32,
  /** Most parsed static catalog indexes kept in memory at once. */
  catalogCacheEntries: 8,
  /** Maximum total indexed catalog items held across the in-memory catalog cache. */
  catalogCacheTotalItems: 20_000,
  /** Longest search query accepted by `clientFilter`. */
  clientFilterQueryLength: 200,
  /** Most whitespace tokens a `clientFilter` token query evaluates. */
  clientFilterMaxTokens: 16,
  /** Chapters one response may return (single-page HTML chapter lists can exceed 250). */
  chaptersItems: 2_000,
  /** Page images one chapter response may return (long webtoons can exceed 250 slices). */
  pagesItems: 1_000,
  /** Longest string a map field may produce. */
  stringLength: 8 * 1024,
  /** Longest stable release id a chapter map may produce. */
  releaseIdLength: 256,
  /** Path steps (`.key`, `[0]`, `[]`) in one expression. */
  pathSteps: 24,
  /** Characters in a CSS selector. */
  selectorLength: 512,
  /** Compounds (+ separators) in one selector. */
  selectorSteps: 16,
  /** DOM elements a selector walk may visit before it stops. */
  selectorNodes: 100_000,
  /** Total characters a bounded `:contains` predicate may inspect per walk. */
  selectorTextChars: 1_000_000,
  /** Pseudo-classes allowed in one v2 selector / one compound. */
  selectorPseudos: 8,
  selectorPseudosPerCompound: 4,
  /** Elements a relationship/selection list (`firstWhere`/`sortBy`) may inspect. */
  selectionList: 1_000,
  /** Path/key comparisons one selection expression may make before it fails. */
  selectionComparisons: 20_000,
  /** Characters in a map template. */
  templateLength: 2_048,
  /** Named context entries one operation may declare. */
  contextEntries: 16,
  /** Most ordered request steps one v2 operation page may declare (default one). */
  steps: 3,
  /** Longest request URL built from a template. */
  urlLength: 2_048,
  /** Longest request header value. */
  headerLength: 512,
  /** Largest POST body a reviewed v2 operation may send. */
  requestBodyBytes: 16 * 1024,
  /** Most fields or GraphQL variables a declared POST body may carry. */
  requestBodyFields: 32,
  /** Longest body field literal or GraphQL document. */
  bodyValueLength: 1024,
  graphqlDocumentLength: 8 * 1024,
  /** Requested result page. */
  page: 10_000,
  /** Requested results per page. */
  pageLimit: 100,
  /**
   * Most repeated values one v2 language grant may put on a request. A larger
   * selection is a typed unsupported mode before any request is made.
   */
  languageValues: 16,
  /**
   * Chapter pages one v2 feed job may fetch. It is the proposal's 20-request
   * per-pass budget and shares the same host request accounting.
   */
  chapterPages: 20,
  /**
   * Raw chapter rows one v2 feed job may map across pages, before release
   * dedupe. An explicit cap is not an error and never permanently disables the
   * provider; the feed reports `complete: false` with a continuation.
   */
  chapterRows: 2_000,
  /** Longest opaque chapter continuation token. */
  continuationLength: 512,
  /** Most genre items one recipe's `sections.genres` may declare. */
  genres: 24,
  /** Longest genre parameter value accepted by `browseGenre`. */
  genreParamLength: 128,
  /** Longest input string a bounded v2 transform will inspect. */
  transformInputLength: 16 * 1024,
  /** Longest string a bounded v2 transform may produce. */
  transformOutputLength: 8 * 1024,
  /** Longest separator literal an indexed `split` transform may declare. */
  transformSeparatorLength: 32,
  /** Longest literal search pattern a `replace` transform may declare. */
  transformPatternLength: 64,
  /** Longest literal replacement text a `replace` transform may declare. */
  transformReplacementLength: 1_024,
  /** Most indexed parts (`split` / `path-segment` index bound, 0-based). */
  transformParts: 64,
  /**
   * Cooperative budget for the synchronous part of one operation (JSON parse,
   * selection, mapping). It is checked between steps; the network wait is
   * bounded separately by `request.timeoutMs`.
   */
  timeBudgetMs: 1_500,
} as const;

/** Default request timeout when a recipe does not declare one. */
export const RECIPE_DEFAULT_TIMEOUT_MS = 15_000;
/** Upper bound for a recipe-declared request timeout. */
export const RECIPE_MAX_TIMEOUT_MS = 30_000;

/** What a source says about the series itself, on a list or on the title's page. */
const SERIES_FACT_FIELDS = ['status', 'releaseYear', 'demographic'] as const;

/** Search-list fields added after v1 was frozen; only a v2 document may map them. */
export const RECIPE_V2_MAP_FIELDS: readonly string[] = [
  'communityScore',
  'chapterCount',
  'latestChapter',
  'latestChapterAt',
  'altTitles',
  'description',
  'tags',
  ...SERIES_FACT_FIELDS,
];

/** The same for the `detail` operation. */
export const RECIPE_V2_DETAIL_FIELDS: readonly string[] = [
  ...SERIES_FACT_FIELDS,
  'authors',
  'artists',
];

/** The scales a source may score titles on; the app always shows 0 to 10. */
export const RECIPE_SCORE_SCALES = [5, 10, 100] as const;

const BROWSE_OPTIONAL_FIELDS = [
  'coverUrl',
  'communityScore',
  'chapterCount',
  'tags',
  ...SERIES_FACT_FIELDS,
  'latestChapter',
  'latestChapterAt',
] as const;
const SEARCH_OPTIONAL_FIELDS = [...BROWSE_OPTIONAL_FIELDS, 'altTitles', 'description'] as const;

/** Map keys each operation understands; the first n entries are required. */
export const RECIPE_MAP_FIELDS: Readonly<
  Record<
    RecipeOperationName,
    { readonly required: readonly string[]; readonly optional: readonly string[] }
  >
> = {
  search: { required: ['mangaId', 'title'], optional: SEARCH_OPTIONAL_FIELDS },
  browseLatest: { required: ['mangaId', 'title'], optional: BROWSE_OPTIONAL_FIELDS },
  browsePopular: { required: ['mangaId', 'title'], optional: BROWSE_OPTIONAL_FIELDS },
  browseTrending: { required: ['mangaId', 'title'], optional: BROWSE_OPTIONAL_FIELDS },
  browseRecent: { required: ['mangaId', 'title'], optional: BROWSE_OPTIONAL_FIELDS },
  browseTopRated: { required: ['mangaId', 'title'], optional: BROWSE_OPTIONAL_FIELDS },
  browseFinished: { required: ['mangaId', 'title'], optional: BROWSE_OPTIONAL_FIELDS },
  browseGenre: { required: ['mangaId', 'title'], optional: BROWSE_OPTIONAL_FIELDS },
  detail: {
    required: ['mangaId', 'title'],
    optional: [
      'description',
      'coverUrl',
      'contentRating',
      'tags',
      'authors',
      'artists',
      ...SERIES_FACT_FIELDS,
    ],
  },
  chapters: {
    required: ['chapterId', 'title', 'index'],
    optional: ['publishedAt', 'language', 'releaseId'],
  },
  pages: { required: ['imageUrl'], optional: [] },
};
