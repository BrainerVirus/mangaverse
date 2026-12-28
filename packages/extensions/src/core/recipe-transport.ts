import type { ProviderOperationTransport, ProviderTransportPolicy } from '@app/platform';
import {
  RECIPE_LIMITS,
  RECIPE_OPERATIONS,
  recipeOperationSteps,
  recipeQueryGrants,
  type Recipe,
  type RecipeLanguagePlan,
  type RecipeOperationStepPlan,
  type RecipeOperationV2,
  type RecipeRequestV2,
} from '@app/extensions-sdk';

function queryGrantsForRequest(
  request: RecipeRequestV2,
  languagePlan: RecipeLanguagePlan | undefined,
): ProviderOperationTransport['query'] {
  const url = request.url;
  const query = url.includes('?') ? url.slice(url.indexOf('?') + 1) : '';
  const grants: Record<
    string,
    { literalValues?: string[]; dynamic?: boolean; maxValues?: number }
  > = {};
  for (const [name, grant] of Object.entries(recipeQueryGrants(query))) {
    grants[name] = {
      ...(grant.literalValues.length > 0 ? { literalValues: [...grant.literalValues] } : {}),
      ...(grant.dynamic ? { dynamic: true } : {}),
      maxValues: RECIPE_LIMITS.languageValues,
    };
  }
  if (
    languagePlan !== undefined &&
    (languagePlan.mode === 'one' || languagePlan.mode === 'repeated')
  ) {
    grants[languagePlan.queryParam] = {
      dynamic: true,
      maxValues: RECIPE_LIMITS.languageValues,
    };
  }
  return Object.keys(grants).length > 0 ? grants : undefined;
}

function stepPolicy(
  step: RecipeOperationStepPlan,
  response: 'html' | 'json',
): ProviderOperationTransport {
  const request = step.request;
  const languagePlan = step.language;
  const headers =
    request.headers !== undefined
      ? Object.fromEntries(
          Object.entries(request.headers).map(([name, value]) => [name.toLowerCase(), value]),
        )
      : undefined;
  const query = queryGrantsForRequest(request, languagePlan);
  const params = Object.fromEntries(
    Object.entries(request.params).map(([name, spec]) => [
      name,
      {
        type: spec.type,
        ...(spec.min !== undefined ? { min: spec.min } : {}),
        ...(spec.max !== undefined ? { max: spec.max } : {}),
        ...(spec.minLength !== undefined ? { minLength: spec.minLength } : {}),
        ...(spec.maxLength !== undefined ? { maxLength: spec.maxLength } : {}),
        ...(spec.enum !== undefined ? { enum: [...spec.enum] } : {}),
      },
    ]),
  );
  return {
    method: request.method,
    url: request.url,
    response,
    params,
    ...(query !== undefined ? { query } : {}),
    ...(headers !== undefined && Object.keys(headers).length > 0 ? { headers } : {}),
    ...(request.contextHeaders !== undefined && request.contextHeaders.length > 0
      ? { contextHeaders: [...request.contextHeaders] }
      : {}),
    ...(request.state !== undefined
      ? {
          state: {
            ...(request.state.cookies !== undefined ? { cookies: request.state.cookies } : {}),
            ...(request.state.token !== undefined ? { token: { ...request.state.token } } : {}),
          },
        }
      : {}),
    ...(request.body !== undefined ? { body: structuredClone(request.body) } : {}),
  };
}

function operationPolicy(
  operation: RecipeOperationV2,
): ProviderOperationTransport | { readonly steps: readonly ProviderOperationTransport[] } {
  const steps = recipeOperationSteps(operation);
  if (operation.steps !== undefined) {
    const last = steps.length - 1;
    return {
      steps: steps.map((step, index) =>
        stepPolicy(step, index === last ? operation.response : 'json'),
      ),
    };
  }
  return stepPolicy(steps[0]!, operation.response);
}

/**
 * Mirrors a reviewed v2 recipe's operation declarations into the desktop
 * transport policy main enforces beside its own allowlist and address checks.
 * Code-provider manifests have no recipe and keep the legacy GET-only path.
 */
export function buildRecipeTransportPolicy(recipe: Recipe): ProviderTransportPolicy | undefined {
  if (recipe.schemaVersion !== 2) return undefined;
  const operations: Record<
    string,
    ProviderOperationTransport | { readonly steps: readonly ProviderOperationTransport[] }
  > = {};
  const declared = recipe.operations as Readonly<Record<string, unknown>>;
  for (const name of RECIPE_OPERATIONS) {
    const operation = declared[name];
    if (operation === undefined) continue;
    operations[name] = operationPolicy(operation as RecipeOperationV2);
  }
  if (Object.keys(operations).length === 0) return undefined;
  return {
    sourceUrl: recipe.source,
    operations: operations as ProviderTransportPolicy['operations'],
  };
}
