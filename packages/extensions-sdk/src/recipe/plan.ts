import type { AppResult } from '@app/shared';
import { err, ok } from '@app/shared';

import { RECIPE_LIMITS, type RecipeOperationName } from './constants.js';
import { isDeclaredRecipeHost } from './domain.js';
import { RECIPE_ERROR_CODES, recipeError } from './errors.js';
import type { Recipe, RecipeOperationV2 } from './schema.js';

/**
 * The host-side per-operation grant (proposal §S9 / §A.5 T2). The worker may
 * ask only for the method, path shape, query names, header names and language
 * values its reviewed v2 operation declares. The check runs before the gate and
 * before I/O; a v1 document keeps its frozen S7 checks and reaches `ok` here.
 */
export interface RecipeRequestIntent {
  readonly url: string;
  readonly method: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
}

const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
const WIRE_LANGUAGE = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/;

function denied(
  operation: RecipeOperationName,
  grant: 'method' | 'path' | 'query' | 'header' | 'language',
  message: string,
): AppResult<never> {
  return err(
    recipeError(RECIPE_ERROR_CODES.grantDenied, message, {
      operation,
      grant,
    }),
  );
}

function templateParts(url: string): { readonly path: string; readonly query: string } | undefined {
  const match = /^https:\/\/[^/?#]+([^?#]*)(?:\?([^#]*))?$/.exec(url);
  if (match === null) return undefined;
  return {
    path: match[1] === undefined || match[1] === '' ? '/' : match[1],
    query: match[2] ?? '',
  };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function pathPattern(template: string): RegExp {
  let pattern = '^';
  let last = 0;
  for (const match of template.matchAll(PLACEHOLDER)) {
    const index = match.index ?? 0;
    pattern += escapeRegExp(template.slice(last, index));
    pattern += '[^/]+';
    last = index + match[0].length;
  }
  pattern += escapeRegExp(template.slice(last));
  pattern += '$';
  return new RegExp(pattern);
}

interface QueryGrant {
  readonly literalValues: readonly string[];
  readonly dynamic: boolean;
}

function decodeQueryPart(value: string): string {
  return new URLSearchParams(`v=${value}`).get('v') ?? '';
}

function queryGrants(query: string): Map<string, QueryGrant> {
  const grants = new Map<string, { literalValues: string[]; dynamic: boolean }>();
  if (query.length === 0) return grants;
  for (const part of query.split('&')) {
    if (part.length === 0) continue;
    const equals = part.indexOf('=');
    const rawName = equals >= 0 ? part.slice(0, equals) : part;
    const rawValue = equals >= 0 ? part.slice(equals + 1) : '';
    const name = decodeQueryPart(rawName);
    const existing = grants.get(name) ?? { literalValues: [], dynamic: false };
    if (rawValue.includes('{')) {
      existing.dynamic = true;
    } else {
      existing.literalValues.push(decodeQueryPart(rawValue));
    }
    grants.set(name, existing);
  }
  return grants;
}

function queryValues(url: URL, name: string): readonly string[] {
  return url.searchParams.getAll(name);
}

function languageGrant(
  operation: RecipeOperationName,
  plan: RecipeOperationV2['language'],
  url: URL,
): AppResult<void> {
  if (plan === undefined || plan.mode === 'none' || plan.mode === 'full-feed') return ok(undefined);
  const values = queryValues(url, plan.queryParam);
  if (plan.mode === 'one' && values.length !== 1) {
    return denied(operation, 'language', 'A one-language operation must send exactly one value.');
  }
  if (plan.mode === 'repeated') {
    if (values.length === 0 || values.length > RECIPE_LIMITS.languageValues) {
      return denied(
        operation,
        'language',
        `A repeated-language operation must send 1-${RECIPE_LIMITS.languageValues} values.`,
      );
    }
  }
  for (const value of values) {
    if (value.length > 35 || !WIRE_LANGUAGE.test(value)) {
      return denied(operation, 'language', 'A language value is not a bounded wire code.');
    }
  }
  return ok(undefined);
}

/**
 * Validates one request intent against the reviewed operation plan. It is
 * independent of what the worker believes it declared: the host rebuilds the
 * allowed path, query and header set from the validated document.
 */
export function validateRecipeRequestIntent(
  recipe: Recipe,
  operation: RecipeOperationName,
  intent: RecipeRequestIntent,
): AppResult<void> {
  // v1 is frozen: S7 already checked the declared host, GET-only method, global
  // header set and budget. Adding shape checks here could change v1 results.
  if (recipe.schemaVersion !== 2) return ok(undefined);
  const planned = recipe.operations[operation];
  if (planned === undefined) {
    return denied(operation, 'path', 'The operation is not declared.');
  }
  const plan: RecipeOperationV2 = planned;
  if (intent.method !== 'GET' || plan.request.method !== 'GET') {
    return denied(operation, 'method', 'Only GET is allowed for a recipe operation.');
  }
  const template = templateParts(plan.request.url);
  if (template === undefined) {
    return denied(operation, 'path', 'The operation request template is not an https URL.');
  }
  if (!URL.canParse(intent.url)) {
    return denied(operation, 'path', 'The request URL is not a URL.');
  }
  const url = new URL(intent.url);
  if (url.protocol !== 'https:') {
    return denied(operation, 'path', 'The request URL must be https.');
  }
  if (url.username.length > 0 || url.password.length > 0) {
    return denied(operation, 'path', 'The request URL may not carry credentials.');
  }
  const host = url.hostname;
  if (!isDeclaredRecipeHost(recipe.domains, host)) {
    return denied(operation, 'path', `The request host "${host}" is not declared.`);
  }
  if (!pathPattern(template.path).test(url.pathname)) {
    return denied(operation, 'path', 'The request path is outside the declared operation plan.');
  }

  const grants = queryGrants(template.query);
  const languagePlan = plan.language;
  if (
    languagePlan !== undefined &&
    (languagePlan.mode === 'one' || languagePlan.mode === 'repeated')
  ) {
    grants.set(languagePlan.queryParam, { literalValues: [], dynamic: true });
  }
  for (const name of new Set(url.searchParams.keys())) {
    const grant = grants.get(name);
    if (grant === undefined) {
      return denied(operation, 'query', `The query parameter "${name}" is not declared.`);
    }
    const values = queryValues(url, name);
    if (values.length > RECIPE_LIMITS.languageValues) {
      return denied(operation, 'query', `The query parameter "${name}" has too many values.`);
    }
    if (!grant.dynamic) {
      if (values.length > grant.literalValues.length) {
        return denied(operation, 'query', `The query parameter "${name}" is repeated.`);
      }
      for (const value of values) {
        if (!grant.literalValues.includes(value)) {
          return denied(operation, 'query', `The query parameter "${name}" changed its value.`);
        }
      }
    }
  }

  const declaredHeaders = new Set(
    Object.keys(plan.request.headers ?? {}).map((name) => name.toLowerCase()),
  );
  for (const name of Object.keys(intent.headers ?? {})) {
    if (!declaredHeaders.has(name.toLowerCase())) {
      return denied(operation, 'header', `The request header "${name}" is not declared.`);
    }
  }

  const language = languageGrant(operation, plan.language, url);
  if (!language.ok) return language;
  return ok(undefined);
}
