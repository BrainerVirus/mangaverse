import type { ProviderManifest } from '@app/shared';
import type {
  ProviderChapter,
  ProviderContext,
  ProviderContract,
  ProviderDetails,
  ProviderPage,
  ProviderRequest,
  ProviderRequestClient,
  ProviderSearchResult,
} from '@app/extensions-sdk';
import {
  createProviderRequestClient,
  defineProvider,
  RECIPE_ERROR_CODES,
  runRecipeOperation,
  type Recipe,
  type RecipeOperationName,
  type RecipeOperationResultMap,
} from '@app/extensions-sdk';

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
  RECIPE_ERROR_CODES.itemLimit,
  RECIPE_ERROR_CODES.responseLimit,
  RECIPE_ERROR_CODES.stringLimit,
  RECIPE_ERROR_CODES.selectorLimit,
  RECIPE_ERROR_CODES.timeLimit,
  RECIPE_ERROR_CODES.operationUnsupported,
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
  /** The injected transport: main-process IPC on desktop, the page's fetch on web. */
  readonly fetchImpl: typeof globalThis.fetch;
  /** Per-provider rate gate, shared with the app's provider binding. */
  readonly gate?: Parameters<typeof createProviderRequestClient>[0]['gate'];
  readonly timeoutMs?: number;
  /** Called once per structural failure before the error is rethrown. */
  readonly onRuntimeFailure?: (error: unknown) => void;
}

/** Interactive bounds the engine does not carry; the recipe sets the URL and timeout. */
function requestFor(
  client: ProviderRequestClient,
  ctx: ProviderContext,
): (input: ProviderRequest) => ReturnType<ProviderRequestClient['request']> {
  return (input) =>
    client.request({
      ...input,
      ...(ctx.signal !== undefined ? { signal: ctx.signal } : {}),
      ...(ctx.maxGateWaitMs !== undefined ? { maxGateWaitMs: ctx.maxGateWaitMs } : {}),
      ...(ctx.settings?.rateLimitOverrideRpm !== undefined
        ? { requestsPerMinute: ctx.settings.rateLimitOverrideRpm }
        : {}),
    });
}

async function invoke<K extends RecipeOperationName>(
  recipe: Recipe,
  operation: K,
  params: Readonly<Record<string, unknown>>,
  client: ProviderRequestClient,
  ctx: ProviderContext,
  onRuntimeFailure: ((error: unknown) => void) | undefined,
): Promise<RecipeOperationResultMap[K]> {
  const result = await runRecipeOperation(recipe, operation, params, {
    request: requestFor(client, ctx),
  });
  if (!result.ok) {
    if (isRecipeStructuralFailure(result.error)) onRuntimeFailure?.(result.error);
    throw result.error;
  }
  return result.value;
}

/**
 * A recipe as a normal provider contract. Every call runs the recipe engine
 * through the injected request client, so search/detail/chapters/pages go
 * through the same gate, allowlist and limits as a code provider. The engine
 * re-validates the document on every call.
 *
 * The engine's parse/selection work is synchronous and cooperatively bounded
 * (1.5 s), not preemptive. Provider calls run outside React render inside the
 * request client's own deadline, so one recipe cannot hold the UI for longer
 * than that bound while others keep working; a dedicated worker is not added
 * in this slice.
 */
export function createRecipeProvider(
  recipe: Recipe,
  options: CreateRecipeProviderOptions,
): ProviderContract {
  const client = createProviderRequestClient({
    fetchImpl: options.fetchImpl,
    ...(options.gate !== undefined ? { gate: options.gate } : {}),
    defaultTimeoutMs: options.timeoutMs ?? 20_000,
  });

  const invokeWith =
    <K extends RecipeOperationName>(operation: K) =>
    (params: Readonly<Record<string, unknown>>, ctx: ProviderContext) =>
      invoke(recipe, operation, params, client, ctx, options.onRuntimeFailure);

  /** Only params the recipe declares may reach the engine. */
  const declares = (operation: RecipeOperationName, name: string): boolean =>
    recipe.operations[operation]?.request.params?.[name] !== undefined;

  const provider: ProviderContract = {
    manifest: options.manifest,
    ...(recipe.operations.search !== undefined
      ? {
          search: async (ctx: ProviderContext, input): Promise<ProviderSearchResult> =>
            invokeWith('search')(
              {
                query: input.query,
                ...(input.page !== undefined && declares('search', 'page')
                  ? { page: input.page }
                  : {}),
                ...(input.limit !== undefined && declares('search', 'limit')
                  ? { limit: input.limit }
                  : {}),
              },
              ctx,
            ),
        }
      : {}),
    ...(recipe.operations.detail !== undefined
      ? {
          getDetails: async (ctx: ProviderContext, mangaId): Promise<ProviderDetails> =>
            invokeWith('detail')({ mangaId: String(mangaId) }, ctx),
        }
      : {}),
    ...(recipe.operations.chapters !== undefined
      ? {
          getChapters: async (ctx: ProviderContext, mangaId): Promise<readonly ProviderChapter[]> =>
            invokeWith('chapters')({ mangaId: String(mangaId) }, ctx),
        }
      : {}),
    ...(recipe.operations.pages !== undefined
      ? {
          getPages: async (
            ctx: ProviderContext,
            mangaId,
            chapterId,
          ): Promise<readonly ProviderPage[]> =>
            invokeWith('pages')({ mangaId: String(mangaId), chapterId: String(chapterId) }, ctx),
        }
      : {}),
  };

  return defineProvider(provider);
}
