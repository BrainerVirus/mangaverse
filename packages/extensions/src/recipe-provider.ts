import type { ProviderManifest } from '@app/shared';
import {
  contentSelectionNoMatchError,
  normalizeChapterLanguage,
  singleDeclaredLanguage,
  UNKNOWN_LANGUAGE_TAG,
} from '@app/shared';
import type {
  ProviderChapter,
  ProviderContext,
  ProviderContract,
  ProviderDetails,
  ProviderPage,
  ProviderSearchResult,
  ProviderSectionDefinition,
} from '@app/extensions-sdk';
import {
  defineProvider,
  isRecipeSearchShapedOperation,
  RECIPE_ERROR_CODES,
  recipeError,
  type Recipe,
  type RecipeOperationName,
  type RecipeOperationV2,
  type RecipeRuntimeResultMap,
} from '@app/extensions-sdk';

import type { RecipeRuntimePort, RecipeRuntimeRunContext } from './recipe-runtime.js';

/** The recipe error codes that mean the provider itself is unusable. */
const STRUCTURAL_RECIPE_CODES = new Set<string>([
  RECIPE_ERROR_CODES.invalid,
  RECIPE_ERROR_CODES.unsupportedVersion,
  RECIPE_ERROR_CODES.documentTooLarge,
  RECIPE_ERROR_CODES.domainUndeclared,
  RECIPE_ERROR_CODES.requestInvalid,
  RECIPE_ERROR_CODES.parseInvalid,
  RECIPE_ERROR_CODES.parseMissing,
  RECIPE_ERROR_CODES.parseAmbiguous,
  RECIPE_ERROR_CODES.stringLimit,
  RECIPE_ERROR_CODES.operationUnsupported,
  RECIPE_ERROR_CODES.rpcVersionMismatch,
  RECIPE_ERROR_CODES.rpcProtocol,
  RECIPE_ERROR_CODES.rpcMessageTooLarge,
  RECIPE_ERROR_CODES.rpcPayloadInvalid,
  RECIPE_ERROR_CODES.rpcDigestMismatch,
  RECIPE_ERROR_CODES.rpcRequestDenied,
  RECIPE_ERROR_CODES.rpcRequestLimit,
  RECIPE_ERROR_CODES.grantDenied,
  RECIPE_ERROR_CODES.languageUnsupported,
  RECIPE_ERROR_CODES.continuationInvalid,
]);

/**
 * Whether a runtime error means the recipe document or its mapping is wrong,
 * unlike a transport timeout. Only these mark the provider unavailable; a
 * transient network failure must not disable a working recipe.
 */
export function isRecipeStructuralFailure(error: unknown): boolean {
  if (error === null || typeof error !== 'object' || !('code' in error)) return false;
  const code = (error as { readonly code?: unknown }).code;
  return typeof code === 'string' && STRUCTURAL_RECIPE_CODES.has(code);
}

export interface CreateRecipeProviderOptions {
  /** The runtime manifest derived from the recipe (domains, capabilities, names). */
  readonly manifest: ProviderManifest;
  /** SHA-256 of the canonical document; the worker load handshake re-checks it. */
  readonly digest: string;
  /** The worker-backed runtime for this installation. */
  readonly runtime: RecipeRuntimePort;
  /** Called once per structural failure before the error is rethrown. */
  readonly onRuntimeFailure?: (error: unknown) => void;
}

/** Bounded continuation passes one provider call may follow; each pass has its own engine budget. */
const MAX_CHAPTER_FEED_PASSES = 5;

function runtimeContext(ctx: ProviderContext, continuation?: string): RecipeRuntimeRunContext {
  return {
    ...(ctx.signal !== undefined ? { signal: ctx.signal } : {}),
    ...(ctx.timeoutMs !== undefined ? { timeoutMs: ctx.timeoutMs } : {}),
    ...(ctx.maxGateWaitMs !== undefined ? { maxGateWaitMs: ctx.maxGateWaitMs } : {}),
    ...(ctx.onAnswerAge !== undefined ? { onAnswerAge: ctx.onAnswerAge } : {}),
    ...(ctx.contentSelection !== undefined ? { contentSelection: ctx.contentSelection } : {}),
    ...(ctx.settings?.rateLimitOverrideRpm !== undefined
      ? { requestsPerMinute: ctx.settings.rateLimitOverrideRpm }
      : {}),
    ...(continuation !== undefined ? { continuation } : {}),
  };
}

const RECIPE_SECTION_SPECS: readonly {
  readonly key: 'latest' | 'trending' | 'popular' | 'recent' | 'topRated' | 'finished';
  readonly operation:
    | 'browseLatest'
    | 'browseTrending'
    | 'browsePopular'
    | 'browseRecent'
    | 'browseTopRated'
    | 'browseFinished';
  readonly definition: ProviderSectionDefinition;
}[] = [
  {
    key: 'latest',
    operation: 'browseLatest',
    definition: {
      id: 'latest',
      title: 'Latest updates',
      capability: 'discovery.latest',
      browse: 'browseLatest',
    },
  },
  {
    key: 'trending',
    operation: 'browseTrending',
    definition: {
      id: 'trending',
      title: 'Trending this month',
      capability: 'discovery.browse',
      browse: 'browseTrending',
    },
  },
  {
    key: 'popular',
    operation: 'browsePopular',
    definition: {
      id: 'popular',
      title: 'Popular',
      capability: 'discovery.popular',
      browse: 'browsePopular',
    },
  },
  {
    key: 'recent',
    operation: 'browseRecent',
    definition: {
      id: 'recent',
      title: 'Recently added',
      capability: 'discovery.browse',
      browse: 'browseRecent',
    },
  },
  {
    key: 'topRated',
    operation: 'browseTopRated',
    definition: {
      id: 'top-rated',
      title: 'Top rated',
      capability: 'discovery.browse',
      browse: 'browseTopRated',
    },
  },
  {
    key: 'finished',
    operation: 'browseFinished',
    definition: {
      id: 'finished',
      title: 'Finished: read in one go',
      capability: 'discovery.browse',
      browse: 'browseFinished',
    },
  },
];

/**
 * How a section's operation pages. A recipe without a limit gets whatever length the site sends,
 * and one without pagination has a single page.
 */
function pagingOf({
  pagination,
}: Pick<RecipeOperationV2, 'pagination'>): Pick<
  ProviderSectionDefinition,
  'ownPageSize' | 'onePage'
> {
  const sized =
    pagination !== undefined && 'limitParam' in pagination && pagination.limitParam !== undefined;
  return {
    ...(sized ? {} : { ownPageSize: true }),
    ...(pagination === undefined ? { onePage: true } : {}),
  };
}

/**
 * Discover sections a v2 recipe explicitly declares, in fixed order. Each section
 * must match its declared browse operation and capability; an absent declaration
 * is omitted rather than guessed.
 */
export function recipeDiscoverSections(recipe: Recipe): readonly ProviderSectionDefinition[] {
  if (recipe.schemaVersion !== 2 || recipe.sections === undefined) return [];
  const sections: ProviderSectionDefinition[] = [];
  for (const spec of RECIPE_SECTION_SPECS) {
    if (recipe.sections[spec.key]?.operation !== spec.operation) continue;
    const operation = recipe.operations[spec.operation];
    if (operation === undefined) continue;
    if (!recipe.capabilities.includes(spec.operation)) continue;
    sections.push({ ...spec.definition, ...pagingOf(operation) });
  }
  return sections;
}

/**
 * Discover genre tiles a v2 recipe explicitly declares under `sections.genres`.
 * Each tile references `browseGenre` and carries the source's genre parameter in `tagId`.
 */
export function recipeDiscoverGenres(recipe: Recipe): readonly ProviderSectionDefinition[] {
  if (recipe.schemaVersion !== 2 || recipe.sections?.genres === undefined) return [];
  if (recipe.sections.genres.operation !== 'browseGenre') return [];
  if (recipe.operations.browseGenre === undefined) return [];
  if (!recipe.capabilities.includes('browseGenre')) return [];
  const paging = pagingOf(recipe.operations.browseGenre);
  return recipe.sections.genres.items.map((item) => ({
    id: item.id,
    title: item.title,
    capability: 'discovery.browse',
    browse: 'browseGenre',
    tagId: item.genre,
    ...paging,
  }));
}

/**
 * A recipe as a normal provider contract. Every call runs the validated recipe
 * in the dedicated worker through the host's request gate and transport, so
 * search/detail/chapters/pages and declared browse operations use the same
 * allowlist, limits and cancellation as a code provider. The renderer never
 * parses provider documents or maps them on the UI thread.
 */
export function createRecipeProvider(
  recipe: Recipe,
  options: CreateRecipeProviderOptions,
): ProviderContract {
  const invoke = async <K extends RecipeOperationName>(
    operation: K,
    ctx: ProviderContext,
    params: Readonly<Record<string, unknown>>,
    continuation?: string,
  ): Promise<RecipeRuntimeResultMap[K]> => {
    const resolution = ctx.contentSelectionResolution;
    if (
      resolution?.noMatch === true &&
      (isRecipeSearchShapedOperation(operation) || operation === 'chapters')
    ) {
      throw contentSelectionNoMatchError({
        providerId: ctx.providerId,
        available: resolution.available,
      });
    }
    const result = await options.runtime.run(operation, params, runtimeContext(ctx, continuation));
    if (!result.ok) {
      if (isRecipeStructuralFailure(result.error)) options.onRuntimeFailure?.(result.error);
      throw result.error;
    }
    return result.value;
  };

  const defaultLanguage = singleDeclaredLanguage(options.manifest.languages);

  /**
   * A v2 paged feed is consumed across bounded continuations, deduplicated by
   * release. An explicit pass cap or a repeated continuation is a typed error,
   * never an unbounded fetch loop; rows accumulated before a cap stay returned
   * only when the worker reported no continuation.
   */
  const chapterItems = async (
    ctx: ProviderContext,
    mangaId: string,
  ): Promise<readonly ProviderChapter[]> => {
    const byRelease = new Map<string, ProviderChapter>();
    const seenContinuations = new Set<string>();
    let continuation: string | undefined;
    const collect = (items: readonly ProviderChapter[]): void => {
      for (const chapter of items) {
        const key = chapter.releaseId ?? chapter.id;
        if (byRelease.has(key)) continue;
        const normalized =
          defaultLanguage !== undefined &&
          normalizeChapterLanguage(chapter.language) === UNKNOWN_LANGUAGE_TAG
            ? { ...chapter, language: defaultLanguage }
            : chapter;
        byRelease.set(key, normalized);
      }
    };
    for (let pass = 0; pass < MAX_CHAPTER_FEED_PASSES; pass += 1) {
      const value = await invoke('chapters', ctx, { mangaId }, continuation);
      if (!('items' in value)) {
        collect(value);
        return [...byRelease.values()];
      }
      collect(value.items);
      if (value.complete) return [...byRelease.values()];
      if (value.next === undefined) return [...byRelease.values()];
      if (value.next === continuation || seenContinuations.has(value.next)) {
        throw recipeError(
          RECIPE_ERROR_CODES.continuationInvalid,
          'A chapter feed continuation repeated without progress.',
          { providerId: ctx.providerId },
        );
      }
      seenContinuations.add(value.next);
      continuation = value.next;
    }
    throw recipeError(
      RECIPE_ERROR_CODES.continuationLimit,
      `A chapter feed did not finish within ${MAX_CHAPTER_FEED_PASSES} bounded passes.`,
      { providerId: ctx.providerId },
    );
  };

  const operationEntries = recipe.operations as Readonly<Record<string, unknown>>;
  const hasOperation = (operation: RecipeOperationName): boolean =>
    operationEntries[operation] !== undefined;

  /** Only params the recipe declares (any request step) may reach the engine. */
  const declares = (operation: RecipeOperationName, name: string): boolean => {
    const entry = operationEntries[operation];
    if (entry === undefined || typeof entry !== 'object') return false;
    const hasParam = (request: unknown): boolean => {
      if (request === null || typeof request !== 'object') return false;
      const params = (request as { readonly params?: unknown }).params;
      if (params === null || typeof params !== 'object') return false;
      return Object.prototype.hasOwnProperty.call(params, name);
    };
    const steps = (entry as { readonly steps?: unknown }).steps;
    if (Array.isArray(steps)) return steps.some((step) => hasParam(step));
    return hasParam((entry as { readonly request?: unknown }).request);
  };

  const pagedBrowse =
    (
      operation:
        | 'browseLatest'
        | 'browsePopular'
        | 'browseTrending'
        | 'browseRecent'
        | 'browseTopRated'
        | 'browseFinished',
    ) =>
    async (
      ctx: ProviderContext,
      input: { readonly page?: number; readonly limit?: number; readonly offset?: number },
    ): Promise<ProviderSearchResult> =>
      invoke(operation, ctx, {
        ...(input.page !== undefined && declares(operation, 'page') ? { page: input.page } : {}),
        ...(input.limit !== undefined && declares(operation, 'limit')
          ? { limit: input.limit }
          : {}),
        ...(input.offset !== undefined && declares(operation, 'offset')
          ? { offset: input.offset }
          : {}),
      });

  const discoverSections = recipeDiscoverSections(recipe);
  const discoverGenres = recipeDiscoverGenres(recipe);
  const hasClientFilteredSearch =
    recipe.schemaVersion === 2 && recipe.operations.search?.clientFilter !== undefined;

  const provider: ProviderContract = {
    manifest: options.manifest,
    ...(discoverSections.length > 0 ? { discoverSections } : {}),
    ...(discoverGenres.length > 0 ? { discoverGenres } : {}),
    ...(recipe.operations['search'] !== undefined
      ? {
          search: async (ctx: ProviderContext, input): Promise<ProviderSearchResult> =>
            invoke('search', ctx, {
              query: input.query,
              ...(input.page !== undefined &&
              (declares('search', 'page') || hasClientFilteredSearch)
                ? { page: input.page }
                : {}),
              ...(input.limit !== undefined &&
              (declares('search', 'limit') || hasClientFilteredSearch)
                ? { limit: input.limit }
                : {}),
            }),
        }
      : {}),
    ...(hasOperation('browseLatest') ? { browseLatest: pagedBrowse('browseLatest') } : {}),
    ...(hasOperation('browsePopular') ? { browsePopular: pagedBrowse('browsePopular') } : {}),
    ...(hasOperation('browseTrending') ? { browseTrending: pagedBrowse('browseTrending') } : {}),
    ...(hasOperation('browseRecent') ? { browseRecent: pagedBrowse('browseRecent') } : {}),
    ...(hasOperation('browseTopRated') ? { browseTopRated: pagedBrowse('browseTopRated') } : {}),
    ...(hasOperation('browseFinished') ? { browseFinished: pagedBrowse('browseFinished') } : {}),
    ...(hasOperation('browseGenre')
      ? {
          browseGenre: async (ctx: ProviderContext, input): Promise<ProviderSearchResult> => {
            const genre = input.genre ?? input.tagId;
            return invoke('browseGenre', ctx, {
              ...(genre !== undefined ? { genre } : {}),
              ...(input.page !== undefined && declares('browseGenre', 'page')
                ? { page: input.page }
                : {}),
              ...(input.limit !== undefined && declares('browseGenre', 'limit')
                ? { limit: input.limit }
                : {}),
              ...(input.offset !== undefined && declares('browseGenre', 'offset')
                ? { offset: input.offset }
                : {}),
            });
          },
        }
      : {}),
    ...(recipe.operations['detail'] !== undefined
      ? {
          getDetails: async (ctx: ProviderContext, mangaId): Promise<ProviderDetails> =>
            invoke('detail', ctx, { mangaId: String(mangaId) }),
        }
      : {}),
    ...(recipe.operations['chapters'] !== undefined
      ? {
          getChapters: async (ctx: ProviderContext, mangaId): Promise<readonly ProviderChapter[]> =>
            chapterItems(ctx, String(mangaId)),
        }
      : {}),
    ...(recipe.operations['pages'] !== undefined
      ? {
          getPages: async (
            ctx: ProviderContext,
            mangaId,
            chapterId,
          ): Promise<readonly ProviderPage[]> =>
            invoke('pages', ctx, {
              ...(declares('pages', 'mangaId') ? { mangaId: String(mangaId) } : {}),
              chapterId: String(chapterId),
            }),
        }
      : {}),
  };

  return defineProvider(provider);
}
