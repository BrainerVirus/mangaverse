import type { AppError } from '@app/shared';
import { createAppError } from '@app/shared';

/**
 * Normalized recipe failures. Every one is a typed `AppError` so the app can
 * isolate a broken provider (spec 05) without parsing prose.
 */
export const RECIPE_ERROR_CODES = {
  invalid: 'extensions.recipe.invalid',
  unsupportedVersion: 'extensions.recipe.unsupported_version',
  documentTooLarge: 'extensions.recipe.document_too_large',
  domainUndeclared: 'extensions.recipe.domain.undeclared',
  paramsMissing: 'extensions.recipe.params.missing',
  paramsInvalid: 'extensions.recipe.params.invalid',
  requestInvalid: 'extensions.recipe.request.invalid',
  parseInvalid: 'extensions.recipe.parse.invalid',
  parseMissing: 'extensions.recipe.parse.missing',
  parseAmbiguous: 'extensions.recipe.parse.ambiguous',
  itemLimit: 'extensions.recipe.limit.items',
  responseLimit: 'extensions.recipe.limit.response',
  stringLimit: 'extensions.recipe.limit.string',
  selectorLimit: 'extensions.recipe.limit.selector',
  timeLimit: 'extensions.recipe.limit.time',
  operationUnsupported: 'extensions.recipe.operation.unsupported',
  transportFailed: 'extensions.recipe.transport.failed',
} as const;

export type RecipeErrorCode = (typeof RECIPE_ERROR_CODES)[keyof typeof RECIPE_ERROR_CODES];

export type RecipeErrorDetails = Readonly<Record<string, string | number | boolean | null>>;

export function recipeError(
  code: RecipeErrorCode,
  message: string,
  details?: RecipeErrorDetails,
): AppError {
  return createAppError({
    code,
    message,
    ...(details !== undefined ? { details } : {}),
  });
}
