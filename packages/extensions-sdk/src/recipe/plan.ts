import type { AppResult } from '@app/shared';
import { err, ok, readOnlyGraphqlDocumentProblem } from '@app/shared';

import {
  RECIPE_BODY_CONTENT_TYPES,
  RECIPE_LIMITS,
  type RecipeOperationName,
  type RecipeRequestContentType,
} from './constants.js';
import { isDeclaredRecipeHost } from './domain.js';
import { parseBoundedJson } from './json.js';
import { RECIPE_ERROR_CODES, recipeError } from './errors.js';
import { matchesRecipePathTemplate, parseRecipeIntentUrl } from './request-url.js';
import {
  isSafeRecipeGenreValue,
  recipeOperationSteps,
  type Recipe,
  type RecipeLanguagePlan,
  type RecipeOperationV2,
  type RecipeParamSpec,
  type RecipeRequestBodyV2,
} from './schema.js';

/**
 * The host-side per-operation grant (proposal §S9 / §A.5 T2/T4). The worker may
 * ask only for the method, path shape, origin, query names, header names, body
 * shape and language values its reviewed v2 operation declares. The check runs
 * before the gate and before I/O; a v1 document keeps its frozen S7 checks and
 * reaches `ok` here for the GET-only shape.
 */
export interface RecipeRequestIntent {
  readonly url: string;
  readonly method: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly timeoutMs: number;
}

export type RecipeTransportSurface = 'desktop' | 'web';

export interface ValidateRecipeRequestOptions {
  /**
   * Web and gateway paths permit reviewed GET and reviewed form/json POST
   * (HEAD, GraphQL, context headers and isolated state remain desktop-only).
   * The default is the stricter web surface; the desktop host opts in explicitly.
   */
  readonly surface?: RecipeTransportSurface;
  /**
   * Which reviewed request step of a v2 operation this intent belongs to
   * (0-based; absent means step 0, the only step for a single-step operation).
   * Each step is validated pre-I/O against its own method/path/query/header/
   * language/body grant.
   */
  readonly stepIndex?: number;
}

export interface NormalizedRecipeIntent {
  readonly body?: string;
  readonly contentType?: RecipeRequestContentType;
}

const WIRE_LANGUAGE = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/;
const TEMPLATE_PLACEHOLDER = /\{[A-Za-z_][A-Za-z0-9_]*\}/g;

type Grant = 'method' | 'path' | 'query' | 'header' | 'language' | 'body' | 'state';

function denied(operation: RecipeOperationName, grant: Grant, message: string): AppResult<never> {
  return err(
    recipeError(RECIPE_ERROR_CODES.grantDenied, message, {
      operation,
      grant,
    }),
  );
}

interface TemplateInfo {
  readonly path: string;
  readonly query: string;
  readonly origin: string;
}

function templateInfo(url: string): TemplateInfo | undefined {
  const match = /^https:\/\/[^/?#]+([^?#]*)(?:\?([^#]*))?$/.exec(url);
  if (match === null) return undefined;
  const normalized = url.replace(TEMPLATE_PLACEHOLDER, 'x');
  if (!URL.canParse(normalized)) return undefined;
  const parsed = new URL(normalized);
  if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '') {
    return undefined;
  }
  if (parsed.port !== '') return undefined;
  return {
    path: match[1] === undefined || match[1] === '' ? '/' : match[1],
    query: match[2] ?? '',
    origin: parsed.origin,
  };
}

/** The query grant map for a reviewed v2 template; exported for transport policy compilation. */
export function recipeQueryGrants(
  query: string,
): Readonly<
  Record<string, { readonly literalValues: readonly string[]; readonly dynamic: boolean }>
> {
  const grants = queryGrants(query);
  return Object.fromEntries(
    [...grants.entries()].map(([name, grant]) => [
      name,
      { literalValues: [...grant.literalValues], dynamic: grant.dynamic },
    ]),
  );
}

function decodeQueryPart(value: string): string {
  return new URLSearchParams(`v=${value}`).get('v') ?? '';
}

function queryGrants(query: string): Map<string, { literalValues: string[]; dynamic: boolean }> {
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
  plan: RecipeLanguagePlan | undefined,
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

function isPlainRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sameKeys(
  actual: readonly string[],
  expected: readonly string[],
): {
  readonly ok: boolean;
  readonly missing: readonly string[];
  readonly extra: readonly string[];
} {
  const expectedSet = new Set(expected);
  const actualSet = new Set(actual);
  const missing = expected.filter((name) => !actualSet.has(name));
  const extra = actual.filter((name) => !expectedSet.has(name));
  return { ok: missing.length === 0 && extra.length === 0, missing, extra };
}

function stringParamProblem(spec: RecipeParamSpec | undefined, value: string): string | undefined {
  if (spec === undefined) return 'references an undeclared param';
  if (spec.type === 'string') {
    if (spec.minLength !== undefined && value.length < spec.minLength)
      return 'is shorter than its param minimum';
    if (spec.maxLength !== undefined && value.length > spec.maxLength)
      return 'is longer than its param maximum';
    if (spec.enum !== undefined && !spec.enum.includes(value)) return 'is outside its param enum';
    return undefined;
  }
  if (spec.type === 'integer') {
    if (!/^-?\d{1,16}$/.test(value)) return 'is not an integer param value';
    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed)) return 'is not a safe integer param value';
    if (spec.min !== undefined && parsed < spec.min) return 'is below its param minimum';
    if (spec.max !== undefined && parsed > spec.max) return 'is above its param maximum';
    if (spec.enum !== undefined && !spec.enum.includes(parsed)) return 'is outside its param enum';
    return undefined;
  }
  if (value !== 'true' && value !== 'false') return 'is not a boolean param value';
  const parsed = value === 'true';
  if (spec.enum !== undefined && !spec.enum.includes(parsed)) return 'is outside its param enum';
  return undefined;
}

function typedParamProblem(spec: RecipeParamSpec | undefined, value: unknown): string | undefined {
  if (spec === undefined) return 'references an undeclared param';
  if (spec.type === 'string') {
    if (typeof value !== 'string') return 'must be a string param value';
    return stringParamProblem(spec, value);
  }
  if (spec.type === 'integer') {
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
      return 'must be an integer param value';
    }
    if (spec.min !== undefined && value < spec.min) return 'is below its param minimum';
    if (spec.max !== undefined && value > spec.max) return 'is above its param maximum';
    if (spec.enum !== undefined && !spec.enum.includes(value)) return 'is outside its param enum';
    return undefined;
  }
  if (typeof value !== 'boolean') return 'must be a boolean param value';
  if (spec.enum !== undefined && !spec.enum.includes(value)) return 'is outside its param enum';
  return undefined;
}

function bodyFieldValue(
  fieldName: string,
  declaration: unknown,
  value: unknown,
  params: Readonly<Record<string, RecipeParamSpec>>,
):
  | { readonly ok: true; readonly canonical: string | number | boolean }
  | { readonly ok: false; readonly message: string } {
  if (isPlainRecord(declaration) && typeof declaration['param'] === 'string') {
    const problem = typedParamProblem(params[declaration['param']], value);
    if (problem !== undefined) {
      return { ok: false, message: `Body field "${fieldName}" ${problem}.` };
    }
    return { ok: true, canonical: value as string | number | boolean };
  }
  if (typeof declaration === 'string') {
    if (typeof value !== 'string' || value !== declaration) {
      return { ok: false, message: `Body field "${fieldName}" changed its literal value.` };
    }
    return { ok: true, canonical: declaration };
  }
  if (typeof declaration === 'number') {
    if (typeof value !== 'number' || value !== declaration) {
      return { ok: false, message: `Body field "${fieldName}" changed its literal value.` };
    }
    return { ok: true, canonical: declaration };
  }
  if (typeof declaration === 'boolean') {
    if (typeof value !== 'boolean' || value !== declaration) {
      return { ok: false, message: `Body field "${fieldName}" changed its literal value.` };
    }
    return { ok: true, canonical: declaration };
  }
  return { ok: false, message: `Body field "${fieldName}" has an unsupported declaration.` };
}

function validateFormBody(
  operation: RecipeOperationName,
  declaration: Extract<RecipeRequestBodyV2, { kind: 'form' }>,
  body: string,
  params: Readonly<Record<string, RecipeParamSpec>>,
): AppResult<string> {
  const declaredNames = Object.keys(declaration.fields);
  const parsed = new URLSearchParams(body);
  const seen = new Set<string>();
  const values = new Map<string, string>();
  for (const [name, value] of parsed.entries()) {
    if (seen.has(name)) {
      return denied(operation, 'body', `Form body field "${name}" is repeated.`);
    }
    seen.add(name);
    values.set(name, value);
  }
  const keys = sameKeys([...seen], declaredNames);
  if (!keys.ok) {
    if (keys.extra.length > 0) {
      return denied(operation, 'body', `Form body field "${keys.extra[0]}" is not declared.`);
    }
    return denied(operation, 'body', `Form body field "${keys.missing[0]}" is missing.`);
  }
  const canonical = new URLSearchParams();
  for (const name of declaredNames) {
    const field = declaration.fields[name]!;
    const value = values.get(name) ?? '';
    if (isPlainRecord(field) && typeof field['param'] === 'string') {
      const problem = stringParamProblem(params[field['param']], value);
      if (problem !== undefined) {
        return denied(operation, 'body', `Form body field "${name}" ${problem}.`);
      }
      canonical.append(name, value);
    } else {
      const expected = String(field);
      if (value !== expected) {
        return denied(operation, 'body', `Form body field "${name}" changed its literal value.`);
      }
      canonical.append(name, expected);
    }
  }
  return ok(canonical.toString());
}

function validateJsonBody(
  operation: RecipeOperationName,
  declaration: Extract<RecipeRequestBodyV2, { kind: 'json' }>,
  body: string,
  params: Readonly<Record<string, RecipeParamSpec>>,
): AppResult<string> {
  const parsedBody = parseBoundedJson(body, RECIPE_LIMITS.requestBodyBytes);
  if (!parsedBody.ok) {
    return denied(operation, 'body', 'JSON body is not valid JSON.');
  }
  const parsedJson: unknown = parsedBody.value;
  if (!isPlainRecord(parsedJson)) {
    return denied(operation, 'body', 'JSON body must be an object.');
  }
  const declaredNames = Object.keys(declaration.fields);
  const keys = sameKeys(Object.keys(parsedJson), declaredNames);
  if (!keys.ok) {
    if (keys.extra.length > 0) {
      return denied(operation, 'body', `JSON body field "${keys.extra[0]}" is not declared.`);
    }
    return denied(operation, 'body', `JSON body field "${keys.missing[0]}" is missing.`);
  }
  const canonical: Record<string, string | number | boolean> = {};
  for (const name of declaredNames) {
    const result = bodyFieldValue(name, declaration.fields[name], parsedJson[name], params);
    if (!result.ok) return denied(operation, 'body', result.message);
    canonical[name] = result.canonical;
  }
  return ok(JSON.stringify(canonical));
}

function validateGraphqlBody(
  operation: RecipeOperationName,
  declaration: Extract<RecipeRequestBodyV2, { kind: 'graphql' }>,
  body: string,
  params: Readonly<Record<string, RecipeParamSpec>>,
): AppResult<string> {
  const documentProblem = readOnlyGraphqlDocumentProblem(
    declaration.document,
    declaration.operationName,
  );
  if (documentProblem !== undefined) {
    return denied(operation, 'body', `GraphQL document ${documentProblem}.`);
  }
  const parsedBody = parseBoundedJson(body, RECIPE_LIMITS.requestBodyBytes);
  if (!parsedBody.ok) {
    return denied(operation, 'body', 'GraphQL body is not valid JSON.');
  }
  const parsedJson: unknown = parsedBody.value;
  if (!isPlainRecord(parsedJson)) {
    return denied(operation, 'body', 'GraphQL body must be a JSON object.');
  }
  const allowedKeys = new Set(['operationName', 'query', 'variables']);
  for (const key of Object.keys(parsedJson)) {
    if (!allowedKeys.has(key)) {
      return denied(operation, 'body', `GraphQL body field "${key}" is not allowed.`);
    }
  }
  if (parsedJson['operationName'] !== declaration.operationName) {
    return denied(operation, 'body', 'GraphQL operationName changed.');
  }
  if (parsedJson['query'] !== declaration.document) {
    return denied(operation, 'body', 'GraphQL query document changed.');
  }
  const declaredNames = Object.keys(declaration.variables ?? {});
  const rawVariables = parsedJson['variables'];
  if (declaration.variables === undefined) {
    if (rawVariables !== undefined) {
      return denied(operation, 'body', 'GraphQL variables were not declared.');
    }
  } else {
    if (!isPlainRecord(rawVariables)) {
      return denied(operation, 'body', 'GraphQL variables must be an object.');
    }
    const keys = sameKeys(Object.keys(rawVariables), declaredNames);
    if (!keys.ok) {
      if (keys.extra.length > 0) {
        return denied(operation, 'body', `GraphQL variable "${keys.extra[0]}" is not declared.`);
      }
      return denied(operation, 'body', `GraphQL variable "${keys.missing[0]}" is missing.`);
    }
  }
  const canonicalVariables: Record<string, string | number | boolean> = {};
  if (declaration.variables !== undefined) {
    for (const name of declaredNames) {
      const result = bodyFieldValue(
        name,
        declaration.variables[name],
        (rawVariables as Record<string, unknown>)[name],
        params,
      );
      if (!result.ok) return denied(operation, 'body', result.message);
      canonicalVariables[name] = result.canonical;
    }
  }
  return ok(
    JSON.stringify({
      operationName: declaration.operationName,
      query: declaration.document,
      ...(declaration.variables !== undefined ? { variables: canonicalVariables } : {}),
    }),
  );
}

function validateBody(
  operation: RecipeOperationName,
  plan: RecipeRequestBodyV2,
  body: string,
  params: Readonly<Record<string, RecipeParamSpec>>,
): AppResult<string> {
  if (body.length > RECIPE_LIMITS.requestBodyBytes) {
    return denied(operation, 'body', 'The request body is too large.');
  }
  switch (plan.kind) {
    case 'form':
      return validateFormBody(operation, plan, body, params);
    case 'json':
      return validateJsonBody(operation, plan, body, params);
    case 'graphql':
      return validateGraphqlBody(operation, plan, body, params);
  }
}

const HOST_OWNED_HEADERS = new Set([
  'authorization',
  'content-length',
  'content-type',
  'cookie',
  'host',
  'origin',
  'proxy-authorization',
  'referer',
]);

/** Mitigates header smuggling from the worker: only reviewed names/values pass. */
function validateHeaders(
  operation: RecipeOperationName,
  plan: { readonly headers?: Readonly<Record<string, string>> | undefined },
  intentHeaders: Readonly<Record<string, string>> | undefined,
): AppResult<void> {
  const declared = new Map(
    Object.entries(plan.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]),
  );
  for (const [rawName, value] of Object.entries(intentHeaders ?? {})) {
    const name = rawName.toLowerCase();
    if (HOST_OWNED_HEADERS.has(name)) {
      return denied(operation, 'header', `The request header "${name}" is host-owned.`);
    }
    if (!declared.has(name)) {
      return denied(operation, 'header', `The request header "${name}" is not declared.`);
    }
    if (value !== declared.get(name)) {
      return denied(operation, 'header', `The request header "${name}" changed its value.`);
    }
  }
  return ok(undefined);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function decodeSegment(segment: string): string {
  return new URLSearchParams(`v=${segment.replaceAll('+', '%2B')}`).get('v') ?? '';
}

function extractPlaceholderFromText(
  templateText: string,
  actualText: string,
  placeholderName: string,
): string | undefined {
  let pattern = '^';
  let last = 0;
  let captureIndex = 0;
  let targetGroup = -1;
  for (const match of templateText.matchAll(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g)) {
    const at = match.index ?? 0;
    pattern += escapeRegExp(templateText.slice(last, at));
    captureIndex += 1;
    if (match[1] === placeholderName) {
      targetGroup = captureIndex;
    }
    pattern += '(.+?)';
    last = at + match[0].length;
  }
  if (targetGroup < 0) return undefined;
  pattern += escapeRegExp(templateText.slice(last));
  pattern += '$';
  const matched = new RegExp(pattern).exec(actualText);
  return matched?.[targetGroup];
}

function validateBrowseGenreIntent(
  operation: RecipeOperationName,
  template: TemplateInfo,
  url: URL,
  params: Readonly<Record<string, RecipeParamSpec>>,
): AppResult<void> {
  if (operation !== 'browseGenre') return ok(undefined);
  const spec = params['genre'];
  let checked = false;

  if (template.path.includes('{genre}')) {
    const templateSegments = template.path.split('/');
    const actualSegments = url.pathname.split('/');
    for (let index = 0; index < templateSegments.length; index += 1) {
      const templateSegment = templateSegments[index] ?? '';
      if (!templateSegment.includes('{genre}')) continue;
      const actualSegment = actualSegments[index] ?? '';
      const raw = extractPlaceholderFromText(templateSegment, actualSegment, 'genre');
      if (raw === undefined) {
        return denied(operation, 'path', 'The browseGenre path segment does not carry a genre.');
      }
      const decoded = decodeSegment(raw);
      if (!isSafeRecipeGenreValue(decoded)) {
        return denied(operation, 'path', 'The browseGenre path genre value is not safe.');
      }
      const problem = stringParamProblem(spec, decoded);
      if (problem !== undefined) {
        return denied(operation, 'path', `The browseGenre genre ${problem}.`);
      }
      checked = true;
    }
  }

  if (template.query.includes('{genre}')) {
    for (const part of template.query.split('&')) {
      if (part.length === 0) continue;
      const equals = part.indexOf('=');
      if (equals < 0) continue;
      const rawName = part.slice(0, equals);
      const rawValue = part.slice(equals + 1);
      if (!rawValue.includes('{genre}')) continue;
      const name = decodeQueryPart(rawName);
      const values = queryValues(url, name);
      if (values.length !== 1) {
        return denied(
          operation,
          'query',
          `The browseGenre query parameter "${name}" must appear exactly once.`,
        );
      }
      const extracted = extractPlaceholderFromText(rawValue, values[0] ?? '', 'genre');
      if (extracted === undefined || !isSafeRecipeGenreValue(extracted)) {
        return denied(operation, 'query', 'The browseGenre query genre value is not safe.');
      }
      const problem = stringParamProblem(spec, extracted);
      if (problem !== undefined) {
        return denied(operation, 'query', `The browseGenre genre ${problem}.`);
      }
      checked = true;
    }
  }

  if (!checked) {
    return denied(
      operation,
      'path',
      'The browseGenre template must declare a {genre} placeholder.',
    );
  }
  return ok(undefined);
}

/**
 * Validates one request intent against the reviewed operation plan. It is
 * independent of what the worker believes it declared: the host rebuilds the
 * allowed origin, path, query, headers, body and language set from the
 * validated document.
 */
export function validateRecipeRequestIntent(
  recipe: Recipe,
  operation: RecipeOperationName,
  intent: RecipeRequestIntent,
  options: ValidateRecipeRequestOptions = {},
): AppResult<NormalizedRecipeIntent> {
  const surface: RecipeTransportSurface = options.surface ?? 'web';
  // v1 is frozen: S7 already checked the declared host, GET-only method, global
  // header set and budget. Adding shape checks here could change v1 results.
  if (recipe.schemaVersion !== 2) {
    if (options.stepIndex !== undefined && options.stepIndex !== 0) {
      return denied(operation, 'path', 'A frozen v1 recipe has exactly one request step.');
    }
    if (intent.method !== 'GET' || (intent.body !== undefined && intent.body !== '')) {
      return denied(operation, 'method', 'Only GET is allowed for a frozen v1 recipe.');
    }
    return ok({});
  }
  const planned = recipe.operations[operation];
  if (planned === undefined) {
    return denied(operation, 'path', 'The operation is not declared.');
  }
  const plan: RecipeOperationV2 = planned;
  const steps = recipeOperationSteps(plan);
  const requestedStep = options.stepIndex ?? 0;
  if (!Number.isSafeInteger(requestedStep) || requestedStep < 0) {
    return denied(operation, 'path', 'The request step is outside the declared operation plan.');
  }
  const step = steps[requestedStep];
  if (step === undefined) {
    return denied(operation, 'path', 'The request step is outside the declared operation plan.');
  }
  const request = step.request;
  const languagePlan = step.language;
  if (surface !== 'desktop') {
    if (
      (request.method !== 'GET' && request.method !== 'POST') ||
      (intent.method !== 'GET' && intent.method !== 'POST')
    ) {
      return denied(operation, 'method', 'Only GET or POST is allowed on this transport surface.');
    }
    if (request.method === 'POST' && request.body?.kind === 'graphql') {
      return denied(operation, 'body', 'GraphQL POST operations are desktop-only.');
    }
    if (request.contextHeaders !== undefined && request.contextHeaders.length > 0) {
      return denied(operation, 'header', 'Context headers are desktop-only.');
    }
    if (request.state !== undefined) {
      return denied(operation, 'state', 'Isolated state slots are desktop-only.');
    }
  }
  if (intent.method !== request.method) {
    return denied(
      operation,
      'method',
      'The request method is outside the declared operation plan.',
    );
  }
  const template = templateInfo(request.url);
  if (template === undefined) {
    return denied(operation, 'path', 'The operation request template is not an https URL.');
  }
  const parsed = parseRecipeIntentUrl(intent.url);
  if (!parsed.ok) return parsed;
  const url: URL = parsed.value;
  if (url.origin !== template.origin) {
    return denied(operation, 'path', 'The request origin is outside the declared operation plan.');
  }
  const host: string = url.hostname;
  if (!isDeclaredRecipeHost(recipe.domains, host)) {
    return denied(operation, 'path', `The request host "${host}" is not declared.`);
  }
  if (!matchesRecipePathTemplate(url.pathname, template.path)) {
    return denied(operation, 'path', 'The request path is outside the declared operation plan.');
  }

  const grants = queryGrants(template.query);
  if (
    languagePlan !== undefined &&
    (languagePlan.mode === 'one' || languagePlan.mode === 'repeated')
  ) {
    grants.set(languagePlan.queryParam, { literalValues: [], dynamic: true });
  }
  const queryNames: readonly string[] = [...url.searchParams.keys()];
  for (const name of queryNames) {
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

  const genreCheck = validateBrowseGenreIntent(operation, template, url, request.params);
  if (!genreCheck.ok) return genreCheck;

  const headers = validateHeaders(operation, request, intent.headers);
  if (!headers.ok) return headers;

  if (request.method !== 'POST') {
    if (intent.body !== undefined && intent.body !== '') {
      return denied(operation, 'body', 'Only POST operations may carry a request body.');
    }
  } else {
    const bodyDeclaration = request.body;
    if (bodyDeclaration === undefined) {
      return denied(operation, 'body', 'This POST operation does not declare a body.');
    }
    if (typeof intent.body !== 'string') {
      return denied(operation, 'body', 'A POST operation requires its declared body.');
    }
    const body = validateBody(operation, bodyDeclaration, intent.body, request.params);
    if (!body.ok) return body;
    const language = languageGrant(operation, languagePlan, url);
    if (!language.ok) return language;
    return ok({
      body: body.value,
      contentType: RECIPE_BODY_CONTENT_TYPES[bodyDeclaration.kind],
    });
  }

  const language = languageGrant(operation, languagePlan, url);
  if (!language.ok) return language;
  return ok({});
}
