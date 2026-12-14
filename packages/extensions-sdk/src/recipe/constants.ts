/** Version of the recipe document format. Old documents must keep validating. */
export const RECIPE_SCHEMA_VERSION = 1;

/**
 * Version of the shipped interpreter. It is part of the worker cache key and the
 * RPC handshake: a worker built for another interpreter version must not run a
 * job, even when the recipe digest matches.
 */
export const RECIPE_ENGINE_VERSION = 1;

/** Version of the worker message envelope (`recipe/rpc.ts`). */
export const RECIPE_RPC_VERSION = 1;

/** Operations a recipe may declare. */
export const RECIPE_OPERATIONS = ['search', 'detail', 'chapters', 'pages'] as const;
export type RecipeOperationName = (typeof RECIPE_OPERATIONS)[number];

/**
 * The closed transform set. A recipe names one of these; it never carries code.
 * Adding a name is a schema change, not a recipe change.
 */
export const RECIPE_TRANSFORMS = [
  'trim',
  'absolute-url',
  'number',
  'date-iso',
  'strip-html',
  'decode-entities',
] as const;
export type RecipeTransformName = (typeof RECIPE_TRANSFORMS)[number];

/** Response formats a recipe operation can select from. */
export const RECIPE_RESPONSE_FORMATS = ['json', 'html'] as const;
export type RecipeResponseFormat = (typeof RECIPE_RESPONSE_FORMATS)[number];

/** Params a request template can substitute. */
export const RECIPE_PARAM_TYPES = ['string', 'integer', 'boolean'] as const;
export type RecipeParamType = (typeof RECIPE_PARAM_TYPES)[number];

/**
 * Request headers a recipe may set. Everything else (cookies, authorization,
 * host and forwarding headers) is refused: the transport owns those.
 */
export const RECIPE_ALLOWED_HEADERS = ['accept', 'accept-language', 'user-agent'] as const;
export type RecipeAllowedHeader = (typeof RECIPE_ALLOWED_HEADERS)[number];

/**
 * Hard bounds. Parsing and selection are pure and synchronous; the host runs
 * the engine off the UI thread (a worker or the Electron data process), and
 * every bound below keeps one operation's work small enough to stay responsive.
 */
export const RECIPE_LIMITS = {
  /** Serialized recipe documents larger than this are rejected before parsing. */
  documentBytes: 64 * 1024,
  /** A response body larger than this is not parsed at all. */
  responseBytes: 2 * 1024 * 1024,
  /** Items one operation may return. More means the recipe selected wrong. */
  items: 250,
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
  selectorNodes: 20_000,
  /** Characters in a map template. */
  templateLength: 2_048,
  /** Named context entries one operation may declare. */
  contextEntries: 16,
  /** Longest request URL built from a template. */
  urlLength: 2_048,
  /** Longest request header value. */
  headerLength: 512,
  /** Requested result page. */
  page: 10_000,
  /** Requested results per page. */
  pageLimit: 100,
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

/** Map keys each operation understands; the first n entries are required. */
export const RECIPE_MAP_FIELDS: Readonly<
  Record<
    RecipeOperationName,
    { readonly required: readonly string[]; readonly optional: readonly string[] }
  >
> = {
  search: { required: ['mangaId', 'title'], optional: ['coverUrl'] },
  detail: {
    required: ['mangaId', 'title'],
    optional: ['description', 'coverUrl', 'contentRating', 'tags'],
  },
  chapters: {
    required: ['chapterId', 'title', 'index'],
    optional: ['publishedAt', 'language', 'releaseId'],
  },
  pages: { required: ['imageUrl'], optional: [] },
};
