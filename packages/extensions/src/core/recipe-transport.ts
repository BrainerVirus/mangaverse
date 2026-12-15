import type { ProviderOperationTransport, ProviderTransportPolicy } from '@app/platform';
import {
  RECIPE_LIMITS,
  recipeQueryGrants,
  type Recipe,
  type RecipeOperationName,
  type RecipeOperationV2,
} from '@app/extensions-sdk';

function queryGrantsForOperation(
  operation: RecipeOperationV2,
): ProviderOperationTransport['query'] {
  const url = operation.request.url;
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
  const language = operation.language;
  if (language !== undefined && (language.mode === 'one' || language.mode === 'repeated')) {
    grants[language.queryParam] = {
      dynamic: true,
      maxValues: RECIPE_LIMITS.languageValues,
    };
  }
  return Object.keys(grants).length > 0 ? grants : undefined;
}

function operationPolicy(operation: RecipeOperationV2): ProviderOperationTransport {
  const headers =
    operation.request.headers !== undefined
      ? Object.fromEntries(
          Object.entries(operation.request.headers).map(([name, value]) => [
            name.toLowerCase(),
            value,
          ]),
        )
      : undefined;
  const query = queryGrantsForOperation(operation);
  const params = Object.fromEntries(
    Object.entries(operation.request.params).map(([name, spec]) => [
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
    method: operation.request.method,
    url: operation.request.url,
    params,
    ...(query !== undefined ? { query } : {}),
    ...(headers !== undefined && Object.keys(headers).length > 0 ? { headers } : {}),
    ...(operation.request.contextHeaders !== undefined &&
    operation.request.contextHeaders.length > 0
      ? { contextHeaders: [...operation.request.contextHeaders] }
      : {}),
    ...(operation.request.state !== undefined
      ? {
          state: {
            ...(operation.request.state.cookies !== undefined
              ? { cookies: operation.request.state.cookies }
              : {}),
            ...(operation.request.state.token !== undefined
              ? { token: { ...operation.request.state.token } }
              : {}),
          },
        }
      : {}),
    ...(operation.request.body !== undefined
      ? { body: structuredClone(operation.request.body) }
      : {}),
  };
}

/**
 * Mirrors a reviewed v2 recipe's operation declarations into the desktop
 * transport policy main enforces beside its own allowlist and address checks.
 * Code-provider manifests have no recipe and keep the legacy GET-only path.
 */
export function buildRecipeTransportPolicy(recipe: Recipe): ProviderTransportPolicy | undefined {
  if (recipe.schemaVersion !== 2) return undefined;
  const operations: Record<string, ProviderOperationTransport> = {};
  for (const name of [
    'search',
    'detail',
    'chapters',
    'pages',
  ] as const satisfies readonly RecipeOperationName[]) {
    const operation = recipe.operations[name];
    if (operation === undefined) continue;
    operations[name] = operationPolicy(operation as RecipeOperationV2);
  }
  if (Object.keys(operations).length === 0) return undefined;
  return {
    sourceUrl: recipe.source,
    operations: operations as ProviderTransportPolicy['operations'],
  };
}
