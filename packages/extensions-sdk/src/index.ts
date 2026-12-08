export type {
  ProviderAuthState,
  ProviderChapter,
  ProviderContext,
  ProviderContract,
  ProviderDetails,
  ProviderDownloadInfo,
  ProviderMethodName,
  ProviderPage,
  ProviderRequest,
  ProviderSearchInput,
  ProviderSearchResult,
  ProviderSearchResultItem,
  ProviderTag,
} from './contract-types.js';

export {
  assertProviderSupports,
  CAPABILITY_TO_PROVIDER_METHOD,
  getRequiredMethodsForCapabilities,
} from './capabilities.js';
export { defineProvider } from './define-provider.js';
export { validateProviderContract, providerMethodGuard } from './validate-contract.js';
export { createProviderRequestClient } from './request-client.js';
export type {
  ProviderRequestClient,
  ProviderRequestClientOptions,
  ProviderRequestResponse,
} from './request-client.js';
export { createRequestGate, parseRetryAfterMs } from './request-gate.js';
export type { RequestGate, RequestGateAcquireOptions, RequestGateOptions } from './request-gate.js';
export {
  parseHtml,
  parseHtmlAttr,
  parseHtmlText,
  querySelectorAllNodes,
  resolveUrl,
} from './parse-html.js';
export type { ParsedHtmlRoot } from './parse-html.js';
export { normalizeProviderError, redactUrlForErrorDetails } from './errors.js';
export type { NormalizeProviderErrorContext } from './errors.js';
export { createMockProvider } from './mock-provider.js';
export type { CreateMockProviderOptions } from './mock-provider.js';
export { runProviderContractTests } from './contract-tests.js';
export type { ProviderContractTestResult } from './contract-tests.js';
export { validateRemoteManifestUrlForFetch } from './manifest-url.js';
export {
  RECIPE_ALLOWED_HEADERS,
  RECIPE_DEFAULT_TIMEOUT_MS,
  RECIPE_ERROR_CODES,
  RECIPE_LIMITS,
  RECIPE_MAP_FIELDS,
  RECIPE_MAX_TIMEOUT_MS,
  RECIPE_OPERATIONS,
  RECIPE_PARAM_TYPES,
  RECIPE_RESPONSE_FORMATS,
  RECIPE_SCHEMA_VERSION,
  RECIPE_TRANSFORMS,
  isRecipeDocument,
  parseRecipeDocument,
  runRecipeOperation,
  validateRecipeDocument,
} from './recipe/index.js';
export type {
  Recipe,
  RecipeAllowedHeader,
  RecipeChaptersParams,
  RecipeDetailParams,
  RecipeEngineDeps,
  RecipeErrorCode,
  RecipeErrorDetails,
  RecipeHtmlMapEntry,
  RecipeMapEntry,
  RecipeOperation,
  RecipeOperationName,
  RecipeOperationResultMap,
  RecipePagesParams,
  RecipePagination,
  RecipeParamSpec,
  RecipeParamType,
  RecipeRequest,
  RecipeResponseFormat,
  RecipeSearchParams,
  RecipeTransformName,
} from './recipe/index.js';
