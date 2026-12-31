/**
 * Server-side plan compilation and boundary enforcement (proposal S14a/§4
 * "Gateway v2", §A.5 T4 web).
 *
 * The gateway policy artifact contains reviewed descriptor documents. This
 * module compiles each one into the same per-operation shape S9 froze for the
 * host: a static or wildcard HTTPS origin, a path template, permitted query
 * names and literal values, a declared header subset, an optional language
 * mode/count, response content types and bounded byte/time limits.
 *
 * The compile output is the authority. A caller's provider/version/digest/
 * operation/url values only *select* a compiled plan; every request is checked
 * against that plan again before any outbound request, so a forged client claim
 * can narrow a request but never widen one.
 *
 * This file is plain TypeScript with erasable syntax only: `node --test` runs
 * it with type stripping and wrangler bundles it without a build step.
 */
import { hostMatches, isBlockedNetworkHost } from './policy.ts';

export const PLAN_OPERATIONS = [
  'search',
  'detail',
  'chapters',
  'pages',
  'browseLatest',
  'browsePopular',
  'browseTrending',
  'browseRecent',
  'browseTopRated',
  'browseFinished',
  'browseGenre',
] as const;
export type PlanOperationName = (typeof PLAN_OPERATIONS)[number];

/** The header names S9 lets a recipe declare. Caller values are never forwarded. */
export const PLAN_ALLOWED_HEADERS = [
  'accept',
  'accept-language',
  'user-agent',
  'x-requested-with',
] as const;

export type PlanHttpMethod = 'GET' | 'POST';
export type PlanBodyKind = 'form' | 'json';

export const PLAN_BODY_CONTENT_TYPES: Readonly<Record<PlanBodyKind, string>> = {
  form: 'application/x-www-form-urlencoded',
  json: 'application/json',
};

const PLAN_LIMITS = {
  urlLength: 4096,
  headerLength: 512,
  languageValues: 16,
  /** Any other repeated parameter, such as a page of title ids; `urlLength` bounds it too. */
  repeatedValues: 100,
  maxBytes: 32 * 1024 * 1024,
  minBytes: 1,
  maxTimeoutMs: 30_000,
  minTimeoutMs: 1_000,
  maxRedirects: 5,
  maxBodyBytes: 16 * 1024,
  maxBodyFields: 32,
  maxBodyValueLength: 1024,
} as const;

const WIRE_LANGUAGE = /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/;
const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
/** A reviewed template names its language values `{language}` or `{translatedLanguage}`. */
const LANGUAGE_PLACEHOLDER = /\{[A-Za-z0-9_]*language\}/i;
const PLACEHOLDER_ANY = /\{[A-Za-z_][A-Za-z0-9_]*\}/g;
const WILDCARD_SEGMENT = /^\{\*([A-Za-z_][A-Za-z0-9_]*)\}$/;
const DOMAIN_PATTERN =
  /^(\*\.)?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
const PROVIDER_ID_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;
const SEMVER_PATTERN = /^\d+\.\d+\.\d+$/;
const RESOURCE_ID_PATTERN = /^[a-z][a-z0-9-]*$/;
const BODY_FIELD_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_.-]*$/;
const PARAM_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const FORBIDDEN_BODY_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const UTF8_ENCODER = new TextEncoder();

export type PlanConstraint =
  | 'method'
  | 'url'
  | 'origin'
  | 'domain'
  | 'path'
  | 'query'
  | 'header'
  | 'language'
  | 'body';

const CONSTRAINT_RANK: Readonly<Record<PlanConstraint, number>> = {
  method: 1,
  url: 2,
  origin: 3,
  domain: 4,
  path: 5,
  query: 6,
  header: 7,
  language: 8,
  body: 9,
};

export interface QueryGrant {
  readonly literalValues: readonly string[];
  readonly dynamic: boolean;
  /** Carries language codes, so it keeps the lower language bound. */
  readonly language: boolean;
}

export interface LanguageConstraint {
  readonly mode: 'one' | 'repeated';
  readonly queryParam: string;
  readonly min: number;
  readonly max: number;
}

export interface GenreConstraint {
  readonly location: 'path' | 'query';
  readonly queryParam?: string;
  readonly rawTemplateValue?: string;
  readonly maxLength: number;
  readonly allowedValues?: readonly string[];
}

export interface PlanParamSpec {
  readonly type: 'string' | 'integer' | 'boolean';
  readonly min?: number;
  readonly max?: number;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly enum?: readonly (string | number | boolean)[];
}

export type PlanBodyFieldValue =
  | { readonly kind: 'literal'; readonly value: string | number | boolean }
  | { readonly kind: 'param'; readonly name: string; readonly spec: PlanParamSpec };

export interface CompiledBodyPlan {
  readonly kind: PlanBodyKind;
  readonly contentType: string;
  readonly fields: ReadonlyMap<string, PlanBodyFieldValue>;
}

export interface CompiledOperationPlan {
  readonly name: string;
  readonly method: PlanHttpMethod;
  /** HTTPS origin patterns. A recipe operation has one; a resource may have several. */
  readonly origins: readonly string[];
  readonly paths: readonly string[];
  readonly query: ReadonlyMap<string, QueryGrant>;
  readonly headers: readonly string[];
  /**
   * Reviewed static `accept` / `accept-language` / `x-requested-with` header
   * values from the signed policy document. Applied by the gateway on top of
   * standard web-traffic defaults; never populated from caller input and never
   * overrides `user-agent`.
   */
  readonly declaredHeaders?: Readonly<Record<string, string>> | undefined;
  readonly body?: CompiledBodyPlan | undefined;
  readonly language: LanguageConstraint | undefined;
  readonly genreConstraints?: readonly GenreConstraint[] | undefined;
  readonly contentTypes: readonly string[];
  /**
   * When `'origin'`, the gateway sends a policy-derived `Referer: <sourceOrigin>/`
   * on outbound requests for this resource plan. Never accepts client Referer.
   */
  readonly imageReferer?: 'origin' | undefined;
  /**
   * Explicit multi-step operation alternatives. Each step is compiled as its
   * own reviewed GET/POST plan; a request must match one declared step plan
   * (no cross-step origin/path/query/header/body mix). Single-step plans omit this.
   */
  readonly steps?: readonly CompiledOperationPlan[];
}

export interface CompiledRedirectEdge {
  readonly from: string;
  readonly toOrigins: readonly string[];
  readonly paths: readonly string[];
  readonly contentTypes: readonly string[];
}

export interface CompiledDocument {
  readonly providerId: string;
  readonly version: string;
  readonly schemaVersion: number;
  readonly sourceOrigin: string | undefined;
  readonly imageReferer: 'origin' | undefined;
  readonly userAgent: string | undefined;
  readonly domains: readonly string[];
  readonly operations: ReadonlyMap<string, CompiledOperationPlan>;
  readonly resources: ReadonlyMap<string, CompiledOperationPlan>;
  readonly redirects: readonly CompiledRedirectEdge[];
  readonly maxBytes: number | undefined;
  readonly timeoutMs: number | undefined;
  readonly maxRedirects: number | undefined;
}

/** A plan for image bytes (`cover`, `page`) rather than for a recipe operation. */
export function isResourcePlan(name: string): boolean {
  return !(PLAN_OPERATIONS as readonly string[]).includes(name);
}

const IMAGE_FILE = /\.(?:avif|gif|jpe?g|jxl|png|webp)$/i;
/** A server may cut the path at these, so what follows says nothing about what it answers. */
const PATH_CUT = /;|%(?:00|23|25|2f|3b|3f|5c)/i;

const bareHost = (hostname: string) => hostname.toLowerCase().replace(/^www\./, '');

/**
 * Whether image bytes from `path` on `host` (normalized) use the image pace, which is apart from
 * the host's metadata pace. On a host that also serves metadata only an image file that is no page
 * of the recipe does: a resource plan there may allow any path, and a page asked for as a picture
 * must not skip the metadata pace. MangaDex never does: it limits each IP to about 5 requests a
 * second (gateway/README.md, "Tuning note").
 */
export function hasImagePace(
  document: CompiledDocument,
  plan: string,
  host: string,
  path: string,
): boolean {
  if (!isResourcePlan(plan) || /(^|\.)mangadex\.(org|network)$/.test(host)) return false;
  const pages = [...document.operations.values()]
    .flatMap((operation) => operation.steps ?? [operation])
    .filter(({ origins }) =>
      origins.some((origin) => bareHost(origin.slice('https://'.length)) === bareHost(host)),
    );
  if (pages.length === 0) return true;
  return (
    IMAGE_FILE.test(path) &&
    !PATH_CUT.test(path) &&
    // Servers answer a page with or without its last slash.
    !pages.some(({ paths }) =>
      paths.some(
        (template) =>
          matchesPathTemplate(path, template) || matchesPathTemplate(`${path}/`, template),
      ),
    )
  );
}

/**
 * Image hosts version their files as `?v=<stamp>` (#894) or a bare numeric
 * asset timestamp such as `?<unix-seconds>` (Rails/Paperclip/CDN cache busters).
 */
function isCacheBuster(plan: string, name: string, values: readonly string[]): boolean {
  if (!isResourcePlan(plan) || values.length !== 1) return false;
  if (name === 'v') return /^[A-Za-z0-9._-]{1,64}$/.test(values[0] ?? '');
  return values[0] === '' && /^\d{1,16}$/.test(name);
}

export interface PlanCompileError {
  readonly code: 'invalid_document' | 'invalid_operation' | 'invalid_language';
  readonly message: string;
  readonly path: string;
}

export type PlanCompileResult =
  | { readonly ok: true; readonly value: CompiledDocument }
  | { readonly ok: false; readonly error: PlanCompileError };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function field(record: Readonly<Record<string, unknown>>, key: string): unknown {
  return record[key];
}

function invalid(path: string, message: string): PlanCompileResult {
  return { ok: false, error: { code: 'invalid_document', message, path } };
}

/** Whether a declared domain/host pattern is a public hostname (wildcard subdomains only). */
export function isPublicHostPattern(value: string): boolean {
  if (value.length === 0 || value.length > 253) return false;
  if (value !== value.toLowerCase()) return false;
  if (!DOMAIN_PATTERN.test(value)) return false;
  if (value.startsWith('*.')) {
    const suffix = value.slice(2);
    // A wildcard must stand for at least one label below a registrable-ish suffix:
    // `*.mangadex.network` is allowed, `*.com` is not.
    if (!suffix.includes('.')) return false;
  }
  return !isBlockedNetworkHost(value.replace(/^\*\./, 'x.'));
}

function normalizeDomain(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const host = value.trim().toLowerCase();
  return isPublicHostPattern(host) ? host : undefined;
}

function decodeQueryPart(value: string): string {
  return new URLSearchParams(`v=${value}`).get('v') ?? '';
}

function queryGrantMap(query: string): Map<string, QueryGrant> {
  const grants = new Map<
    string,
    { literalValues: string[]; dynamic: boolean; language: boolean }
  >();
  if (query.length === 0) return grants;
  for (const part of query.split('&')) {
    if (part.length === 0) continue;
    const equals = part.indexOf('=');
    const rawName = equals >= 0 ? part.slice(0, equals) : part;
    const rawValue = equals >= 0 ? part.slice(equals + 1) : '';
    if (rawName.includes('{')) {
      throw new Error('a query parameter name may not be templated');
    }
    const name = decodeQueryPart(rawName);
    const existing = grants.get(name) ?? { literalValues: [], dynamic: false, language: false };
    if (LANGUAGE_PLACEHOLDER.test(rawValue)) existing.language = true;
    if (rawValue.includes('{')) existing.dynamic = true;
    else existing.literalValues.push(decodeQueryPart(rawValue));
    grants.set(name, existing);
  }
  return grants;
}

interface TemplateParts {
  readonly origins: readonly string[];
  readonly path: string;
  readonly query: string;
}

/**
 * Parses one reviewed request template. Placeholders are only allowed in the
 * path and query; the authority is static and carries no port/credentials.
 * A resource template may declare a wildcard host pattern, but the same scheme,
 * default-port and no-fragment rules apply.
 */
function templateParts(raw: string): TemplateParts | undefined {
  if (raw.length === 0 || raw.length > PLAN_LIMITS.urlLength) return undefined;
  if (raw.includes('#') || raw.includes('\\')) return undefined;
  const replaced = raw.replace(PLACEHOLDER_ANY, 'x');
  if (!URL.canParse(replaced)) return undefined;
  const parsed = new URL(replaced);
  if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '') {
    return undefined;
  }
  if (parsed.port !== '') return undefined;
  const authority = /^https:\/\/([^/?#]+)/.exec(raw)?.[1];
  if (authority === undefined || authority.length === 0) return undefined;
  const host = authority.toLowerCase();
  const pathStart = raw.indexOf('/', 'https://'.length);
  const queryStart = raw.indexOf('?');
  const pathEnd = queryStart >= 0 ? queryStart : raw.length;
  const rawPath = pathStart >= 0 && pathStart < pathEnd ? raw.slice(pathStart, pathEnd) : '/';
  return {
    origins: [`https://${host}`],
    path: rawPath === '' ? '/' : rawPath,
    query: queryStart >= 0 ? raw.slice(queryStart + 1) : '',
  };
}

function queryGrantMapOrError(
  query: string,
):
  | { readonly ok: true; readonly value: Map<string, QueryGrant> }
  | { readonly ok: false; readonly message: string } {
  try {
    return { ok: true, value: queryGrantMap(query) };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : 'query template is invalid',
    };
  }
}

function headersFrom(value: unknown):
  | {
      readonly ok: true;
      readonly names: string[];
      readonly values: Readonly<Record<string, string>>;
    }
  | { readonly ok: false; readonly message: string } {
  if (value === undefined) return { ok: true, names: [], values: {} };
  if (!isRecord(value)) return { ok: false, message: 'headers must be an object' };
  const names: string[] = [];
  const values: Record<string, string> = {};
  for (const [rawName, rawValue] of Object.entries(value)) {
    const name = rawName.toLowerCase();
    if (!(PLAN_ALLOWED_HEADERS as readonly string[]).includes(name)) {
      return { ok: false, message: `header "${name}" is not a recipe header` };
    }
    if (typeof rawValue !== 'string' || rawValue.length > PLAN_LIMITS.headerLength) {
      return { ok: false, message: `header "${name}" has an invalid value` };
    }
    if (name === 'x-requested-with' && rawValue !== 'XMLHttpRequest') {
      return { ok: false, message: 'header "x-requested-with" must be "XMLHttpRequest"' };
    }
    for (let index = 0; index < rawValue.length; index += 1) {
      const code = rawValue.charCodeAt(index);
      if (code < 0x20 || code === 0x7f) {
        return { ok: false, message: `header "${name}" has a control character` };
      }
    }
    if (!names.includes(name)) names.push(name);
    if (name !== 'user-agent' && rawValue.trim().length > 0) {
      values[name] = rawValue;
    }
  }
  return { ok: true, names, values };
}

function contentTypesFrom(
  value: unknown,
  fallbackResponse: unknown,
):
  | { readonly ok: true; readonly value: string[] }
  | { readonly ok: false; readonly message: string } {
  if (value !== undefined) {
    if (!Array.isArray(value) || value.length === 0 || value.length > 16) {
      return { ok: false, message: 'contentTypes must be a non-empty bounded array' };
    }
    const out: string[] = [];
    for (const entry of value) {
      if (typeof entry !== 'string' || entry.length === 0 || entry.length > 80) {
        return { ok: false, message: 'a content type is invalid' };
      }
      const normalized = entry.trim().toLowerCase();
      if (!/^[a-z0-9*]+\/[a-z0-9.*+-]+$/.test(normalized)) {
        return { ok: false, message: 'a content type is invalid' };
      }
      out.push(normalized);
    }
    return { ok: true, value: out };
  }
  if (fallbackResponse === 'html') return { ok: true, value: ['text/html'] };
  if (fallbackResponse === 'json') return { ok: true, value: ['application/json'] };
  return { ok: true, value: [] };
}

function languageFrom(
  value: unknown,
  operationName: string,
  query: Map<string, QueryGrant>,
  path: string,
):
  | { readonly ok: true; readonly value: LanguageConstraint | undefined }
  | { readonly ok: false; readonly error: PlanCompileError } {
  if (value === undefined) return { ok: true, value: undefined };
  if (!isRecord(value)) {
    return {
      ok: false,
      error: { code: 'invalid_language', message: 'language must be an object', path },
    };
  }
  const mode = field(value, 'mode');
  if (mode === 'none') return { ok: true, value: undefined };
  if (mode === 'full-feed') {
    if (operationName !== 'chapters') {
      return {
        ok: false,
        error: {
          code: 'invalid_language',
          message: 'full-feed is only supported for chapters',
          path,
        },
      };
    }
    if (field(value, 'localFilter') !== 'chapter-language') {
      return {
        ok: false,
        error: {
          code: 'invalid_language',
          message: 'a full-feed chapters operation must declare localFilter: chapter-language',
          path,
        },
      };
    }
    return { ok: true, value: undefined };
  }
  if (mode !== 'one' && mode !== 'repeated') {
    return {
      ok: false,
      error: { code: 'invalid_language', message: 'language mode is invalid', path },
    };
  }
  const queryParam = field(value, 'queryParam');
  if (
    typeof queryParam !== 'string' ||
    queryParam.length === 0 ||
    queryParam.length > 64 ||
    !/^[A-Za-z0-9_.[\]]+$/.test(queryParam)
  ) {
    return {
      ok: false,
      error: { code: 'invalid_language', message: 'language queryParam is invalid', path },
    };
  }
  if (query.has(queryParam)) {
    return {
      ok: false,
      error: {
        code: 'invalid_language',
        message: `language query param "${queryParam}" also appears in the request template`,
        path,
      },
    };
  }
  query.set(queryParam, { literalValues: [], dynamic: true, language: true });
  return {
    ok: true,
    value: {
      mode,
      queryParam,
      min: 1,
      max: mode === 'one' ? 1 : PLAN_LIMITS.languageValues,
    },
  };
}

const GENRE_MAX_LENGTH = 128;

function isSafeGenreParamValue(value: string, maxLength = GENRE_MAX_LENGTH): boolean {
  if (value.length === 0 || value.length > maxLength) return false;
  if (value.trim() !== value) return false;
  if (value === '.' || value === '..' || value.includes('..')) return false;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    const char = value[index];
    if (
      code <= 0x1f ||
      code === 0x7f ||
      char === '/' ||
      char === '\\' ||
      char === '?' ||
      char === '#' ||
      char === '&' ||
      char === ';' ||
      char === '@' ||
      char === '%' ||
      char === ':'
    ) {
      return false;
    }
  }
  return true;
}

function genreConstraintsFrom(
  operationName: string,
  request: Readonly<Record<string, unknown>>,
  template: TemplateParts,
  path: string,
):
  | { readonly ok: true; readonly value: readonly GenreConstraint[] | undefined }
  | { readonly ok: false; readonly error: PlanCompileError } {
  if (operationName !== 'browseGenre') return { ok: true, value: undefined };
  let maxLength = GENRE_MAX_LENGTH;
  let allowedValues: readonly string[] | undefined;
  const paramsRaw = field(request, 'params');
  if (paramsRaw !== undefined) {
    if (!isRecord(paramsRaw)) {
      return {
        ok: false,
        error: { code: 'invalid_operation', message: 'request.params must be an object', path },
      };
    }
    const genreParam = field(paramsRaw, 'genre');
    if (genreParam !== undefined) {
      if (!isRecord(genreParam) || field(genreParam, 'type') !== 'string') {
        return {
          ok: false,
          error: {
            code: 'invalid_operation',
            message: 'browseGenre params.genre must declare type: "string"',
            path: `${path}.request.params.genre`,
          },
        };
      }
      const rawMaxLength = field(genreParam, 'maxLength');
      if (rawMaxLength !== undefined) {
        if (
          typeof rawMaxLength !== 'number' ||
          !Number.isSafeInteger(rawMaxLength) ||
          rawMaxLength < 1 ||
          rawMaxLength > GENRE_MAX_LENGTH
        ) {
          return {
            ok: false,
            error: {
              code: 'invalid_operation',
              message: `browseGenre params.genre.maxLength must be 1-${GENRE_MAX_LENGTH}`,
              path: `${path}.request.params.genre.maxLength`,
            },
          };
        }
        maxLength = rawMaxLength;
      }
      const rawEnum = field(genreParam, 'enum');
      if (rawEnum !== undefined) {
        if (!Array.isArray(rawEnum) || rawEnum.length === 0 || rawEnum.length > 50) {
          return {
            ok: false,
            error: {
              code: 'invalid_operation',
              message: 'browseGenre params.genre.enum must be a non-empty bounded array',
              path: `${path}.request.params.genre.enum`,
            },
          };
        }
        const validated: string[] = [];
        for (const entry of rawEnum) {
          if (typeof entry !== 'string' || !isSafeGenreParamValue(entry, maxLength)) {
            return {
              ok: false,
              error: {
                code: 'invalid_operation',
                message: 'browseGenre params.genre.enum contains an unsafe genre value',
                path: `${path}.request.params.genre.enum`,
              },
            };
          }
          validated.push(entry);
        }
        allowedValues = validated;
      }
    }
  }

  const constraints: GenreConstraint[] = [];
  if (template.path.includes('{genre}')) {
    constraints.push({
      location: 'path',
      maxLength,
      ...(allowedValues !== undefined ? { allowedValues } : {}),
    });
  }
  if (template.query.includes('{genre}')) {
    for (const part of template.query.split('&')) {
      if (part.length === 0) continue;
      const equals = part.indexOf('=');
      if (equals < 0) continue;
      const rawName = part.slice(0, equals);
      const rawValue = part.slice(equals + 1);
      if (!rawValue.includes('{genre}')) continue;
      constraints.push({
        location: 'query',
        queryParam: decodeQueryPart(rawName),
        rawTemplateValue: rawValue,
        maxLength,
        ...(allowedValues !== undefined ? { allowedValues } : {}),
      });
    }
  }
  if (constraints.length === 0) {
    return {
      ok: false,
      error: {
        code: 'invalid_operation',
        message: 'browseGenre request.url must include a {genre} placeholder',
        path: `${path}.request.url`,
      },
    };
  }
  return { ok: true, value: constraints };
}

function parsePlanParamSpec(
  raw: unknown,
  path: string,
):
  | { readonly ok: true; readonly value: PlanParamSpec }
  | { readonly ok: false; readonly error: PlanCompileError } {
  const fail = (message: string): { readonly ok: false; readonly error: PlanCompileError } => ({
    ok: false,
    error: { code: 'invalid_operation', message, path },
  });
  if (!isRecord(raw)) return fail('param spec must be an object');
  const type = field(raw, 'type');
  if (type !== 'string' && type !== 'integer' && type !== 'boolean') {
    return fail('param type must be string, integer or boolean');
  }
  const min = field(raw, 'min');
  const max = field(raw, 'max');
  const minLength = field(raw, 'minLength');
  const maxLength = field(raw, 'maxLength');
  const rawEnum = field(raw, 'enum');

  if (type === 'string') {
    if (min !== undefined || max !== undefined) {
      return fail('min/max apply to integer params only');
    }
    if (
      minLength !== undefined &&
      (typeof minLength !== 'number' || !Number.isSafeInteger(minLength) || minLength < 0)
    ) {
      return fail('minLength must be a non-negative integer');
    }
    if (
      maxLength !== undefined &&
      (typeof maxLength !== 'number' || !Number.isSafeInteger(maxLength) || maxLength < 0)
    ) {
      return fail('maxLength must be a non-negative integer');
    }
    if (minLength !== undefined && maxLength !== undefined && minLength > maxLength) {
      return fail('minLength must not exceed maxLength');
    }
  } else if (type === 'integer') {
    if (minLength !== undefined || maxLength !== undefined) {
      return fail('minLength/maxLength apply to string params only');
    }
    if (min !== undefined && (typeof min !== 'number' || !Number.isFinite(min))) {
      return fail('min must be a finite number');
    }
    if (max !== undefined && (typeof max !== 'number' || !Number.isFinite(max))) {
      return fail('max must be a finite number');
    }
    if (min !== undefined && max !== undefined && min > max) {
      return fail('min must not exceed max');
    }
  } else {
    if (
      min !== undefined ||
      max !== undefined ||
      minLength !== undefined ||
      maxLength !== undefined
    ) {
      return fail('boolean params do not accept numeric or length bounds');
    }
  }

  let allowedEnum: readonly (string | number | boolean)[] | undefined;
  if (rawEnum !== undefined) {
    if (!Array.isArray(rawEnum) || rawEnum.length === 0 || rawEnum.length > 50) {
      return fail('param enum must be a non-empty bounded array');
    }
    for (const entry of rawEnum) {
      if (type === 'string' && typeof entry !== 'string') {
        return fail('string param enum entries must be strings');
      }
      if (type === 'integer' && (typeof entry !== 'number' || !Number.isSafeInteger(entry))) {
        return fail('integer param enum entries must be safe integers');
      }
      if (type === 'boolean' && typeof entry !== 'boolean') {
        return fail('boolean param enum entries must be booleans');
      }
    }
    allowedEnum = rawEnum as readonly (string | number | boolean)[];
  }

  return {
    ok: true,
    value: {
      type,
      ...(typeof min === 'number' ? { min } : {}),
      ...(typeof max === 'number' ? { max } : {}),
      ...(typeof minLength === 'number' ? { minLength } : {}),
      ...(typeof maxLength === 'number' ? { maxLength } : {}),
      ...(allowedEnum !== undefined ? { enum: allowedEnum } : {}),
    },
  };
}

function parseBodyPlan(
  rawBody: unknown,
  rawParams: unknown,
  path: string,
):
  | { readonly ok: true; readonly value: CompiledBodyPlan }
  | { readonly ok: false; readonly error: PlanCompileError } {
  const fail = (
    message: string,
    subPath = path,
  ): { readonly ok: false; readonly error: PlanCompileError } => ({
    ok: false,
    error: { code: 'invalid_operation', message, path: subPath },
  });
  if (!isRecord(rawBody)) return fail('request.body must be an object');
  for (const key of Object.keys(rawBody)) {
    if (key !== 'kind' && key !== 'fields') {
      return fail(`request.body contains unsupported property "${key}"`, `${path}.${key}`);
    }
  }
  const kind = field(rawBody, 'kind');
  if (kind !== 'form' && kind !== 'json') {
    return fail('request.body.kind must be "form" or "json"', `${path}.kind`);
  }
  const rawFields = field(rawBody, 'fields');
  if (!isRecord(rawFields)) {
    return fail('request.body.fields must be an object', `${path}.fields`);
  }
  const entries = Object.entries(rawFields);
  if (entries.length > PLAN_LIMITS.maxBodyFields) {
    return fail(
      `request.body.fields may declare at most ${PLAN_LIMITS.maxBodyFields} fields`,
      `${path}.fields`,
    );
  }
  const paramsRecord = isRecord(rawParams) ? rawParams : undefined;
  const fields = new Map<string, PlanBodyFieldValue>();
  for (const [name, value] of entries) {
    if (
      name.length === 0 ||
      name.length > 64 ||
      !BODY_FIELD_NAME_PATTERN.test(name) ||
      FORBIDDEN_BODY_KEYS.has(name)
    ) {
      return fail(`request.body field name "${name}" is invalid`, `${path}.fields.${name}`);
    }
    if (typeof value === 'string') {
      if (value.length > PLAN_LIMITS.maxBodyValueLength) {
        return fail(`request.body field "${name}" exceeds length limit`, `${path}.fields.${name}`);
      }
      fields.set(name, { kind: 'literal', value });
      continue;
    }
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) {
        return fail(`request.body field "${name}" must be finite`, `${path}.fields.${name}`);
      }
      fields.set(name, { kind: 'literal', value });
      continue;
    }
    if (typeof value === 'boolean') {
      fields.set(name, { kind: 'literal', value });
      continue;
    }
    if (isRecord(value)) {
      const valueKeys = Object.keys(value);
      const paramName = field(value, 'param');
      if (
        valueKeys.length !== 1 ||
        valueKeys[0] !== 'param' ||
        typeof paramName !== 'string' ||
        paramName.length === 0 ||
        paramName.length > 64 ||
        !PARAM_NAME_PATTERN.test(paramName)
      ) {
        return fail(
          `request.body field "${name}" has an invalid binding`,
          `${path}.fields.${name}`,
        );
      }
      if (
        paramsRecord === undefined ||
        !Object.prototype.hasOwnProperty.call(paramsRecord, paramName)
      ) {
        return fail(
          `request.body field "${name}" references undeclared param "${paramName}"`,
          `${path}.fields.${name}`,
        );
      }
      const parsedSpec = parsePlanParamSpec(
        paramsRecord[paramName],
        `${path.replace(/\.body$/, '')}.params.${paramName}`,
      );
      if (!parsedSpec.ok) return parsedSpec;
      fields.set(name, { kind: 'param', name: paramName, spec: parsedSpec.value });
      continue;
    }
    return fail(`request.body field "${name}" has an unsupported value`, `${path}.fields.${name}`);
  }
  return {
    ok: true,
    value: {
      kind,
      contentType: PLAN_BODY_CONTENT_TYPES[kind],
      fields,
    },
  };
}

function compileOperationRequest(
  name: string,
  rawOperation: Readonly<Record<string, unknown>>,
  request: Readonly<Record<string, unknown>>,
  languageRaw: unknown,
  domains: readonly string[],
  path: string,
):
  | { readonly ok: true; readonly value: CompiledOperationPlan }
  | { readonly ok: false; readonly error: PlanCompileError } {
  const method = field(request, 'method') ?? 'GET';
  if (method !== 'GET' && method !== 'POST') {
    return {
      ok: false,
      error: { code: 'invalid_operation', message: 'only GET or POST is allowed', path },
    };
  }
  const rawBody = field(request, 'body');
  let bodyPlan: CompiledBodyPlan | undefined;
  if (method === 'GET') {
    if (rawBody !== undefined) {
      return {
        ok: false,
        error: {
          code: 'invalid_operation',
          message: 'only POST requests may declare a body',
          path: `${path}.request.body`,
        },
      };
    }
  } else if (rawBody !== undefined) {
    const parsedBody = parseBodyPlan(rawBody, field(request, 'params'), `${path}.request.body`);
    if (!parsedBody.ok) return parsedBody;
    bodyPlan = parsedBody.value;
  }
  const url = field(request, 'url');
  if (typeof url !== 'string') {
    return {
      ok: false,
      error: { code: 'invalid_operation', message: 'request.url is required', path },
    };
  }
  const template = templateParts(url);
  if (template === undefined || !isValidPathTemplate(template.path, false)) {
    return {
      ok: false,
      error: {
        code: 'invalid_operation',
        message: 'request.url is not a static https template',
        path,
      },
    };
  }
  const origin = template.origins[0] as string;
  const host = origin.slice('https://'.length);
  if (host.includes('{') || !isPublicHostPattern(host) || !hostMatches(domains, host)) {
    return {
      ok: false,
      error: { code: 'invalid_operation', message: 'request host is not declared', path },
    };
  }
  const queryResult = queryGrantMapOrError(template.query);
  if (!queryResult.ok) {
    return {
      ok: false,
      error: { code: 'invalid_operation', message: queryResult.message, path },
    };
  }
  const language = languageFrom(languageRaw, name, queryResult.value, `${path}.language`);
  if (!language.ok) return { ok: false, error: language.error };
  const headers = headersFrom(field(request, 'headers'));
  if (!headers.ok) {
    return { ok: false, error: { code: 'invalid_operation', message: headers.message, path } };
  }
  const contentTypes = contentTypesFrom(
    field(rawOperation, 'contentTypes'),
    field(rawOperation, 'response'),
  );
  if (!contentTypes.ok) {
    return {
      ok: false,
      error: { code: 'invalid_operation', message: contentTypes.message, path },
    };
  }
  const genreConstraints = genreConstraintsFrom(name, request, template, path);
  if (!genreConstraints.ok) return genreConstraints;
  return {
    ok: true,
    value: {
      name,
      method,
      origins: template.origins,
      paths: [template.path],
      query: queryResult.value,
      headers: headers.names,
      ...(Object.keys(headers.values).length > 0 ? { declaredHeaders: headers.values } : {}),
      ...(bodyPlan !== undefined ? { body: bodyPlan } : {}),
      language: language.value,
      ...(genreConstraints.value !== undefined ? { genreConstraints: genreConstraints.value } : {}),
      contentTypes: contentTypes.value,
    },
  };
}

function parseOperation(
  name: string,
  raw: unknown,
  domains: readonly string[],
  path: string,
):
  | { readonly ok: true; readonly value: CompiledOperationPlan }
  | { readonly ok: false; readonly error: PlanCompileError } {
  if (!isRecord(raw)) {
    return {
      ok: false,
      error: { code: 'invalid_operation', message: 'operation must be an object', path },
    };
  }
  const stepsRaw = field(raw, 'steps');
  if (stepsRaw !== undefined) {
    if (field(raw, 'request') !== undefined) {
      return {
        ok: false,
        error: {
          code: 'invalid_operation',
          message: 'declare either request or steps, not both',
          path: `${path}.steps`,
        },
      };
    }
    if (!Array.isArray(stepsRaw) || stepsRaw.length === 0 || stepsRaw.length > 3) {
      return {
        ok: false,
        error: { code: 'invalid_operation', message: 'steps must be 1-3 request plans', path },
      };
    }
    const alternatives: CompiledOperationPlan[] = [];
    for (const [index, stepRaw] of stepsRaw.entries()) {
      if (!isRecord(stepRaw)) {
        return {
          ok: false,
          error: {
            code: 'invalid_operation',
            message: 'a step must be an object',
            path: `${path}.steps.${index}`,
          },
        };
      }
      const isFinal = index === stepsRaw.length - 1;
      const stepLanguage = field(stepRaw, 'language');
      const languageRaw =
        stepLanguage !== undefined ? stepLanguage : isFinal ? field(raw, 'language') : undefined;
      const compiled = compileOperationRequest(
        name,
        raw,
        stepRaw,
        languageRaw,
        domains,
        `${path}.steps.${index}`,
      );
      if (!compiled.ok) return compiled;
      alternatives.push(compiled.value);
    }
    return {
      ok: true,
      value: {
        name,
        method: 'GET',
        origins: [],
        paths: [],
        query: new Map(),
        headers: [],
        language: undefined,
        contentTypes: [],
        steps: alternatives,
      },
    };
  }
  const request = field(raw, 'request');
  if (!isRecord(request)) {
    return {
      ok: false,
      error: { code: 'invalid_operation', message: 'request must be an object', path },
    };
  }
  return compileOperationRequest(name, raw, request, field(raw, 'language'), domains, path);
}

function parseResource(
  name: string,
  raw: unknown,
  domains: readonly string[],
  path: string,
):
  | { readonly ok: true; readonly value: CompiledOperationPlan }
  | { readonly ok: false; readonly error: PlanCompileError } {
  if (!isRecord(raw)) {
    return {
      ok: false,
      error: { code: 'invalid_operation', message: 'resource must be an object', path },
    };
  }
  const originsRaw = field(raw, 'origins');
  if (!Array.isArray(originsRaw) || originsRaw.length === 0 || originsRaw.length > 16) {
    return {
      ok: false,
      error: { code: 'invalid_operation', message: 'resource origins are required', path },
    };
  }
  const origins: string[] = [];
  for (const entry of originsRaw) {
    if (typeof entry !== 'string' || !entry.startsWith('https://')) {
      return {
        ok: false,
        error: { code: 'invalid_operation', message: 'resource origin is invalid', path },
      };
    }
    const host = entry.slice('https://'.length).toLowerCase();
    if (host.includes('/') || host.includes(':') || host.includes('?') || host.includes('#')) {
      return {
        ok: false,
        error: { code: 'invalid_operation', message: 'resource origin is invalid', path },
      };
    }
    if (!isPublicHostPattern(host) || !hostMatches(domains, host)) {
      return {
        ok: false,
        error: { code: 'invalid_operation', message: 'resource origin is not declared', path },
      };
    }
    origins.push(`https://${host}`);
  }
  const pathsRaw = field(raw, 'pathTemplates');
  if (!Array.isArray(pathsRaw) || pathsRaw.length === 0 || pathsRaw.length > 16) {
    return {
      ok: false,
      error: { code: 'invalid_operation', message: 'resource pathTemplates are required', path },
    };
  }
  const paths: string[] = [];
  for (const entry of pathsRaw) {
    if (!isValidPathTemplate(entry, true)) {
      return {
        ok: false,
        error: { code: 'invalid_operation', message: 'resource path template is invalid', path },
      };
    }
    paths.push(entry);
  }
  const contentTypes = contentTypesFrom(field(raw, 'contentTypes'), undefined);
  if (!contentTypes.ok) {
    return { ok: false, error: { code: 'invalid_operation', message: contentTypes.message, path } };
  }
  const rawImageReferer = field(raw, 'imageReferer');
  if (rawImageReferer !== undefined && rawImageReferer !== 'origin') {
    return {
      ok: false,
      error: {
        code: 'invalid_operation',
        message: 'resource imageReferer must be "origin" when set',
        path: `${path}.imageReferer`,
      },
    };
  }
  return {
    ok: true,
    value: {
      name,
      method: 'GET',
      origins,
      paths,
      query: new Map(),
      headers: [],
      language: undefined,
      contentTypes: contentTypes.value,
      ...(rawImageReferer === 'origin' ? { imageReferer: 'origin' as const } : {}),
    },
  };
}

function parseRedirect(
  raw: unknown,
  domains: readonly string[],
  path: string,
):
  | { readonly ok: true; readonly value: CompiledRedirectEdge }
  | { readonly ok: false; readonly error: PlanCompileError } {
  if (!isRecord(raw)) {
    return {
      ok: false,
      error: { code: 'invalid_operation', message: 'redirect must be an object', path },
    };
  }
  const from = normalizeDomain(field(raw, 'from'));
  if (from === undefined) {
    return {
      ok: false,
      error: { code: 'invalid_operation', message: 'redirect.from is invalid', path },
    };
  }
  const to = field(raw, 'to');
  if (typeof to !== 'string' || !to.startsWith('https://')) {
    return {
      ok: false,
      error: { code: 'invalid_operation', message: 'redirect.to is invalid', path },
    };
  }
  const host = to.slice('https://'.length).toLowerCase();
  if (host.includes('/') || host.includes(':') || host.includes('?') || host.includes('#')) {
    return {
      ok: false,
      error: { code: 'invalid_operation', message: 'redirect.to must be an origin', path },
    };
  }
  if (!isPublicHostPattern(host) || !hostMatches(domains, host)) {
    return {
      ok: false,
      error: { code: 'invalid_operation', message: 'redirect.to is not declared', path },
    };
  }
  const pathsRaw = field(raw, 'pathTemplates');
  if (!Array.isArray(pathsRaw) || pathsRaw.length === 0 || pathsRaw.length > 16) {
    return {
      ok: false,
      error: { code: 'invalid_operation', message: 'redirect pathTemplates are required', path },
    };
  }
  const paths: string[] = [];
  for (const entry of pathsRaw) {
    if (!isValidPathTemplate(entry, true)) {
      return {
        ok: false,
        error: { code: 'invalid_operation', message: 'redirect path template is invalid', path },
      };
    }
    paths.push(entry);
  }
  const contentTypes = contentTypesFrom(field(raw, 'contentTypes'), 'json');
  if (!contentTypes.ok) {
    return { ok: false, error: { code: 'invalid_operation', message: contentTypes.message, path } };
  }
  return {
    ok: true,
    value: { from, toOrigins: [`https://${host}`], paths, contentTypes: contentTypes.value },
  };
}

function isValidPathTemplate(entry: unknown, allowWildcardTail: boolean): entry is string {
  if (
    typeof entry !== 'string' ||
    !entry.startsWith('/') ||
    entry.includes('?') ||
    entry.includes('#') ||
    entry.includes('\\') ||
    entry.length > PLAN_LIMITS.urlLength
  ) {
    return false;
  }
  const segments = entry.split('/');
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index] ?? '';
    if (!segment.includes('{*')) continue;
    if (!allowWildcardTail) return false;
    if (index !== segments.length - 1 || !WILDCARD_SEGMENT.test(segment)) return false;
  }
  return true;
}

function parseSourceOrigin(
  raw: unknown,
): { readonly ok: true; readonly value: string | undefined } | { readonly ok: false } {
  if (raw === undefined) return { ok: true, value: undefined };
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > PLAN_LIMITS.urlLength) {
    return { ok: false };
  }
  if (!URL.canParse(raw)) return { ok: false };
  const parsed = new URL(raw);
  if (
    parsed.protocol !== 'https:' ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.port !== '' ||
    parsed.pathname !== '/' ||
    parsed.search !== '' ||
    parsed.hash !== ''
  ) {
    return { ok: false };
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (host.includes('*') || !isPublicHostPattern(host)) return { ok: false };
  return { ok: true, value: `https://${host}` };
}

function parseUserAgent(
  raw: unknown,
): { readonly ok: true; readonly value: string | undefined } | { readonly ok: false } {
  if (raw === undefined) return { ok: true, value: undefined };
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 256 || raw.trim().length === 0) {
    return { ok: false };
  }
  for (let index = 0; index < raw.length; index += 1) {
    const code = raw.charCodeAt(index);
    if (code < 0x20 || code > 0x7e) return { ok: false };
  }
  return { ok: true, value: raw };
}

function boundNumber(value: unknown, min: number, max: number): number | undefined {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    return undefined;
  }
  return value;
}

/**
 * Compiles one reviewed document. It accepts either a v1/v2 recipe document
 * (operations only) or an owner gateway descriptor (operations plus `resources`
 * and `redirects`). Any structural ambiguity is a compile error, which the
 * policy registry turns into a fail-closed entry rather than a permissive one.
 */
export function compileReviewedDocument(document: unknown): PlanCompileResult {
  if (!isRecord(document)) return invalid('', 'document must be an object');
  const schemaVersion = field(document, 'schemaVersion');
  if (schemaVersion !== 1 && schemaVersion !== 2) {
    return invalid('schemaVersion', 'schemaVersion must be 1 or 2');
  }
  const providerId = field(document, 'id');
  if (typeof providerId !== 'string' || !PROVIDER_ID_PATTERN.test(providerId)) {
    return invalid('id', 'id must be a provider slug');
  }
  const version = field(document, 'version');
  if (typeof version !== 'string' || !SEMVER_PATTERN.test(version)) {
    return invalid('version', 'version must be a three-part numeric version');
  }
  const domainsRaw = field(document, 'domains');
  if (!Array.isArray(domainsRaw) || domainsRaw.length === 0 || domainsRaw.length > 32) {
    return invalid('domains', 'domains must be a non-empty bounded array');
  }
  const domains: string[] = [];
  for (const entry of domainsRaw) {
    const domain = normalizeDomain(entry);
    if (domain === undefined) return invalid('domains', 'a declared domain is invalid');
    if (!domains.includes(domain)) domains.push(domain);
  }
  const operationsRaw = field(document, 'operations');
  if (!isRecord(operationsRaw)) return invalid('operations', 'operations must be an object');
  const operations = new Map<string, CompiledOperationPlan>();
  for (const [name, raw] of Object.entries(operationsRaw)) {
    if (!(PLAN_OPERATIONS as readonly string[]).includes(name)) {
      return invalid(`operations.${name}`, 'unknown operation name');
    }
    const compiled = parseOperation(name, raw, domains, `operations.${name}`);
    if (!compiled.ok) return { ok: false, error: compiled.error };
    operations.set(name, compiled.value);
  }
  if (operations.size === 0) return invalid('operations', 'at least one operation is required');

  const rawImageReferer = field(document, 'imageReferer');
  if (rawImageReferer !== undefined && rawImageReferer !== 'origin') {
    return invalid('imageReferer', 'imageReferer must be "origin" when set');
  }
  const docImageReferer: 'origin' | undefined = rawImageReferer === 'origin' ? 'origin' : undefined;

  const sourceParsed = parseSourceOrigin(field(document, 'source'));
  if (!sourceParsed.ok) {
    return invalid('source', 'source must be a valid static HTTPS origin');
  }
  const sourceOrigin = sourceParsed.value;

  const userAgentParsed = parseUserAgent(field(document, 'userAgent'));
  if (!userAgentParsed.ok) {
    return invalid('userAgent', 'userAgent must be a bounded header value without control chars');
  }
  const userAgent = userAgentParsed.value;

  const resources = new Map<string, CompiledOperationPlan>();
  const resourcesRaw = field(document, 'resources');
  if (resourcesRaw !== undefined) {
    if (!isRecord(resourcesRaw)) return invalid('resources', 'resources must be an object');
    for (const [name, raw] of Object.entries(resourcesRaw)) {
      if (!RESOURCE_ID_PATTERN.test(name)) {
        return invalid(`resources.${name}`, 'resource name is invalid');
      }
      const compiled = parseResource(name, raw, domains, `resources.${name}`);
      if (!compiled.ok) return { ok: false, error: compiled.error };
      const effectiveReferer = compiled.value.imageReferer ?? docImageReferer;
      resources.set(
        name,
        effectiveReferer === 'origin'
          ? { ...compiled.value, imageReferer: 'origin' }
          : compiled.value,
      );
    }
  }

  const needsOriginReferer =
    docImageReferer === 'origin' ||
    [...resources.values()].some((resource) => resource.imageReferer === 'origin');
  if (needsOriginReferer) {
    if (sourceOrigin === undefined) {
      return invalid('source', 'source is required when imageReferer is "origin"');
    }
    const sourceHost = sourceOrigin.slice('https://'.length);
    if (!hostMatches(domains, sourceHost)) {
      return invalid('source', 'source host must be declared in domains when imageReferer is set');
    }
  }

  const redirects: CompiledRedirectEdge[] = [];
  const redirectsRaw = field(document, 'redirects');
  if (redirectsRaw !== undefined) {
    if (!Array.isArray(redirectsRaw)) return invalid('redirects', 'redirects must be an array');
    for (const [index, raw] of redirectsRaw.entries()) {
      const compiled = parseRedirect(raw, domains, `redirects.${index}`);
      if (!compiled.ok) return { ok: false, error: compiled.error };
      redirects.push(compiled.value);
    }
  }

  const limitsRaw = field(document, 'limits');
  let maxBytes: number | undefined;
  let timeoutMs: number | undefined;
  let maxRedirects: number | undefined;
  if (limitsRaw !== undefined) {
    if (!isRecord(limitsRaw)) return invalid('limits', 'limits must be an object');
    const declaredBytes = field(limitsRaw, 'maxBytes');
    if (declaredBytes !== undefined) {
      maxBytes = boundNumber(declaredBytes, PLAN_LIMITS.minBytes, PLAN_LIMITS.maxBytes);
      if (maxBytes === undefined) return invalid('limits.maxBytes', 'maxBytes is out of bounds');
    }
    const declaredTimeout = field(limitsRaw, 'timeoutMs');
    if (declaredTimeout !== undefined) {
      timeoutMs = boundNumber(declaredTimeout, PLAN_LIMITS.minTimeoutMs, PLAN_LIMITS.maxTimeoutMs);
      if (timeoutMs === undefined) return invalid('limits.timeoutMs', 'timeoutMs is out of bounds');
    }
    const declaredRedirects = field(limitsRaw, 'maxRedirects');
    if (declaredRedirects !== undefined) {
      maxRedirects = boundNumber(declaredRedirects, 0, PLAN_LIMITS.maxRedirects);
      if (maxRedirects === undefined) {
        return invalid('limits.maxRedirects', 'maxRedirects is out of bounds');
      }
    }
  }

  return {
    ok: true,
    value: {
      providerId,
      version,
      schemaVersion,
      sourceOrigin,
      imageReferer: docImageReferer,
      userAgent,
      domains,
      operations,
      resources,
      redirects,
      maxBytes,
      timeoutMs,
      maxRedirects,
    },
  };
}

// --- Intent URL parsing (mirrors S9 `request-url.ts`) ------------------------

function hasRawUrlForbidden(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x20 || code === 0x7f) return true;
  }
  return false;
}

function hasQueryForbidden(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    const char = value[index];
    if (code <= 0x1f || code === 0x7f || char === ';' || char === '\\') return true;
  }
  return false;
}

function hasPathForbidden(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    const char = value[index];
    if (code <= 0x1f || code === 0x7f || char === '/' || char === '\\') return true;
  }
  return false;
}

function queryPart(raw: string): string {
  const index = raw.indexOf('?');
  return index < 0 ? '' : raw.slice(index + 1);
}

function decodeFormPart(value: string): string {
  return new URLSearchParams(`v=${value.replaceAll('+', '%2B')}`).get('v') ?? '';
}

function queryPartIsSafe(value: string): boolean {
  let decoded = value;
  for (let pass = 0; pass < 8; pass += 1) {
    if (hasQueryForbidden(decoded)) return false;
    const next = decodeFormPart(decoded);
    if (next === decoded) break;
    decoded = next;
  }
  if (hasQueryForbidden(decoded)) return false;
  if (/%[0-9a-f]{2}/i.test(decoded)) return false;
  return true;
}

/** Parses one emitted request URL with the S9 origin/query/fragment rules. */
export function parseIntentUrl(
  raw: string,
): { readonly ok: true; readonly value: URL } | { readonly ok: false; readonly reason: string } {
  if (raw.length === 0 || raw.length > PLAN_LIMITS.urlLength) {
    return { ok: false, reason: 'length' };
  }
  if (hasRawUrlForbidden(raw)) return { ok: false, reason: 'control' };
  if (raw.includes('#')) return { ok: false, reason: 'fragment' };
  if (raw.includes('\\')) return { ok: false, reason: 'backslash' };
  if (queryPart(raw).includes(';')) return { ok: false, reason: 'semicolon' };
  if (!URL.canParse(raw)) return { ok: false, reason: 'malformed' };
  const url = new URL(raw);
  if (url.protocol !== 'https:') return { ok: false, reason: 'protocol' };
  if (url.username.length > 0 || url.password.length > 0)
    return { ok: false, reason: 'credentials' };
  if (url.port !== '') return { ok: false, reason: 'port' };
  if (url.hash !== '') return { ok: false, reason: 'fragment' };
  for (const [name, value] of url.searchParams.entries()) {
    if (!queryPartIsSafe(name) || !queryPartIsSafe(value)) {
      return { ok: false, reason: 'query_separator' };
    }
  }
  return { ok: true, value: url };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function decodePathSegment(segment: string): string {
  return new URLSearchParams(`v=${segment.replaceAll('+', '%2B')}`).get('v') ?? '';
}

function decodedSegmentIsSafe(rawSegment: string): boolean {
  let decoded = rawSegment;
  for (let pass = 0; pass < 3; pass += 1) {
    const next = decodePathSegment(decoded);
    if (next === decoded) break;
    decoded = next;
  }
  if (decoded === '.' || decoded === '..') return false;
  if (hasPathForbidden(decoded)) return false;
  if (/%[0-9a-f]{2}/i.test(decoded)) return false;
  return true;
}

/** Compares raw path segments against a reviewed path template. */
export function matchesPathTemplate(actualPathname: string, templatePath: string): boolean {
  const actualSegments = actualPathname.split('/');
  const templateSegments = (templatePath === '' ? '/' : templatePath).split('/');
  const lastTemplateSegment = templateSegments[templateSegments.length - 1] ?? '';
  const hasWildcardTail = WILDCARD_SEGMENT.test(lastTemplateSegment);
  if (hasWildcardTail) {
    if (actualSegments.length < templateSegments.length) return false;
  } else if (actualSegments.length !== templateSegments.length) {
    return false;
  }
  const fixedCount = hasWildcardTail ? templateSegments.length - 1 : templateSegments.length;
  for (let index = 0; index < fixedCount; index += 1) {
    const templateSegment = templateSegments[index] ?? '';
    const actualSegment = actualSegments[index] ?? '';
    let pattern = '^';
    let last = 0;
    for (const match of templateSegment.matchAll(PLACEHOLDER)) {
      const at = match.index ?? 0;
      pattern += escapeRegExp(templateSegment.slice(last, at));
      pattern += '[^/]+';
      last = at + match[0].length;
    }
    pattern += escapeRegExp(templateSegment.slice(last));
    pattern += '$';
    if (!new RegExp(pattern).test(actualSegment)) return false;
    if (actualSegment.length > 0 && !decodedSegmentIsSafe(actualSegment)) return false;
  }
  if (hasWildcardTail) {
    let sawNonEmpty = false;
    for (let index = fixedCount; index < actualSegments.length; index += 1) {
      const actualSegment = actualSegments[index] ?? '';
      if (actualSegment.length === 0) return false;
      if (!decodedSegmentIsSafe(actualSegment)) return false;
      sawNonEmpty = true;
    }
    if (!sawNonEmpty) return false;
  }
  return true;
}

function originMatches(origins: readonly string[], url: URL): boolean {
  for (const origin of origins) {
    const host = origin.slice('https://'.length);
    if (hostMatches([host], url.hostname)) return true;
  }
  return false;
}

function queryValues(url: URL, name: string): readonly string[] {
  return url.searchParams.getAll(name);
}

export interface RequestIntent {
  readonly url: string;
  readonly method: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string | undefined;
  readonly contentType?: string | undefined;
}

export type PlanValidation =
  | {
      readonly ok: true;
      readonly url: URL;
      readonly method: PlanHttpMethod;
      readonly body?: string | undefined;
      readonly contentType?: string | undefined;
    }
  | {
      readonly ok: false;
      readonly constraint: PlanConstraint;
      readonly reason: string;
    };

function denied(constraint: PlanConstraint, reason: string): PlanValidation {
  return { ok: false, constraint, reason };
}

function headerIntentIsSafe(headers: Readonly<Record<string, string>>): boolean {
  const seen = new Set<string>();
  for (const [rawName, rawValue] of Object.entries(headers)) {
    const name = rawName.toLowerCase();
    if (seen.has(name)) return false;
    seen.add(name);
    if (rawValue.length > PLAN_LIMITS.headerLength) return false;
    for (let index = 0; index < rawValue.length; index += 1) {
      const code = rawValue.charCodeAt(index);
      if (code < 0x20 || code === 0x7f) return false;
    }
  }
  return true;
}

function extractGenrePlaceholder(templateText: string, actualText: string): string | undefined {
  let pattern = '^';
  let last = 0;
  let group = 0;
  let genreGroup = -1;
  for (const match of templateText.matchAll(PLACEHOLDER)) {
    const at = match.index ?? 0;
    pattern += escapeRegExp(templateText.slice(last, at));
    group += 1;
    if (match[1] === 'genre') genreGroup = group;
    pattern += '(.+?)';
    last = at + match[0].length;
  }
  if (genreGroup < 0) return undefined;
  pattern += escapeRegExp(templateText.slice(last));
  pattern += '$';
  return new RegExp(pattern).exec(actualText)?.[genreGroup];
}

function validateGenreConstraints(
  plan: CompiledOperationPlan,
  url: URL,
): PlanValidation | undefined {
  if (plan.genreConstraints === undefined || plan.genreConstraints.length === 0) return undefined;
  for (const constraint of plan.genreConstraints) {
    if (constraint.location === 'query') {
      const paramName = constraint.queryParam ?? 'genre';
      const values = queryValues(url, paramName);
      if (values.length !== 1) {
        return denied('query', 'browseGenre requires a single genre query parameter.');
      }
      const rawTemplateValue = constraint.rawTemplateValue ?? '{genre}';
      const extracted = extractGenrePlaceholder(rawTemplateValue, values[0] ?? '');
      if (
        extracted === undefined ||
        !isSafeGenreParamValue(extracted, constraint.maxLength) ||
        (constraint.allowedValues !== undefined && !constraint.allowedValues.includes(extracted))
      ) {
        return denied('query', 'browseGenre genre parameter is invalid.');
      }
      continue;
    }
    const matchedPath = plan.paths.find((template) => matchesPathTemplate(url.pathname, template));
    if (matchedPath === undefined) {
      return denied('path', 'The request path is outside the reviewed plan.');
    }
    const templateSegments = matchedPath.split('/');
    const actualSegments = url.pathname.split('/');
    for (let index = 0; index < templateSegments.length; index += 1) {
      const templateSegment = templateSegments[index] ?? '';
      if (!templateSegment.includes('{genre}')) continue;
      const actualSegment = actualSegments[index] ?? '';
      const raw = extractGenrePlaceholder(templateSegment, actualSegment);
      if (raw === undefined) {
        return denied('path', 'browseGenre path genre parameter is missing.');
      }
      const decoded = decodePathSegment(raw);
      if (
        !isSafeGenreParamValue(decoded, constraint.maxLength) ||
        (constraint.allowedValues !== undefined && !constraint.allowedValues.includes(decoded))
      ) {
        return denied('path', 'browseGenre path genre parameter is invalid.');
      }
    }
  }
  return undefined;
}

function sameBodyKeys(actual: readonly string[], expected: readonly string[]): boolean {
  if (actual.length !== expected.length) return false;
  const expectedSet = new Set(expected);
  return actual.every((name) => expectedSet.has(name));
}

function stringParamValid(spec: PlanParamSpec, value: string): boolean {
  if (spec.type === 'string') {
    const maxLen = Math.min(
      spec.maxLength ?? PLAN_LIMITS.maxBodyValueLength,
      PLAN_LIMITS.maxBodyValueLength,
    );
    if (value.length > maxLen) return false;
    if (spec.minLength !== undefined && value.length < spec.minLength) return false;
    if (spec.enum !== undefined && !spec.enum.includes(value)) return false;
    return true;
  }
  if (spec.type === 'integer') {
    if (!/^-?\d{1,16}$/.test(value)) return false;
    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed)) return false;
    if (spec.min !== undefined && parsed < spec.min) return false;
    if (spec.max !== undefined && parsed > spec.max) return false;
    if (spec.enum !== undefined && !spec.enum.includes(parsed)) return false;
    return true;
  }
  if (value !== 'true' && value !== 'false') return false;
  const parsed = value === 'true';
  return spec.enum === undefined || spec.enum.includes(parsed);
}

function jsonParamValid(spec: PlanParamSpec, value: unknown): value is string | number | boolean {
  if (spec.type === 'string') {
    if (typeof value !== 'string') return false;
    return stringParamValid(spec, value);
  }
  if (spec.type === 'integer') {
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) return false;
    if (spec.min !== undefined && value < spec.min) return false;
    if (spec.max !== undefined && value > spec.max) return false;
    if (spec.enum !== undefined && !spec.enum.includes(value)) return false;
    return true;
  }
  if (typeof value !== 'boolean') return false;
  return spec.enum === undefined || spec.enum.includes(value);
}

function parseJsonBodyText(
  raw: string,
): { readonly ok: true; readonly value: unknown } | { readonly ok: false } {
  try {
    return { ok: true, value: JSON.parse(raw) as unknown };
  } catch {
    return { ok: false };
  }
}

function validateBodyIntent(
  planBody: CompiledBodyPlan,
  rawBody: string,
): { readonly ok: true; readonly value: string } | { readonly ok: false; readonly reason: string } {
  if (UTF8_ENCODER.encode(rawBody).byteLength > PLAN_LIMITS.maxBodyBytes) {
    return { ok: false, reason: 'The request body exceeds the reviewed limit.' };
  }
  const declaredNames = [...planBody.fields.keys()];
  if (planBody.kind === 'form') {
    const parsed = new URLSearchParams(rawBody);
    const seen = new Set<string>();
    const values = new Map<string, string>();
    for (const [name, value] of parsed.entries()) {
      if (seen.has(name)) {
        return { ok: false, reason: 'A form body field is repeated.' };
      }
      seen.add(name);
      values.set(name, value);
    }
    if (!sameBodyKeys([...seen], declaredNames)) {
      return { ok: false, reason: 'The form body fields do not match the reviewed plan.' };
    }
    const canonical = new URLSearchParams();
    for (const [name, fieldSpec] of planBody.fields) {
      const value = values.get(name) ?? '';
      if (fieldSpec.kind === 'literal') {
        if (value !== String(fieldSpec.value)) {
          return { ok: false, reason: 'A form body field changed its reviewed value.' };
        }
        canonical.append(name, String(fieldSpec.value));
      } else {
        if (!stringParamValid(fieldSpec.spec, value)) {
          return { ok: false, reason: 'A form body parameter is outside its reviewed bounds.' };
        }
        canonical.append(name, value);
      }
    }
    return { ok: true, value: canonical.toString() };
  }

  const parsedJson = parseJsonBodyText(rawBody);
  if (!parsedJson.ok || !isRecord(parsedJson.value)) {
    return { ok: false, reason: 'The JSON body must be a valid object.' };
  }
  const actualKeys = Object.keys(parsedJson.value);
  if (!sameBodyKeys(actualKeys, declaredNames)) {
    return { ok: false, reason: 'The JSON body fields do not match the reviewed plan.' };
  }
  const canonical: Record<string, string | number | boolean> = {};
  for (const [name, fieldSpec] of planBody.fields) {
    const value = parsedJson.value[name];
    if (fieldSpec.kind === 'literal') {
      if (value !== fieldSpec.value) {
        return { ok: false, reason: 'A JSON body field changed its reviewed value.' };
      }
      canonical[name] = fieldSpec.value;
    } else {
      if (!jsonParamValid(fieldSpec.spec, value)) {
        return { ok: false, reason: 'A JSON body parameter is outside its reviewed bounds.' };
      }
      canonical[name] = value;
    }
  }
  return { ok: true, value: JSON.stringify(canonical) };
}

/**
 * Independently re-checks one request intent against one compiled plan. The
 * plan map is rebuilt from the reviewed document; no value on the caller's
 * request can add an origin, path, query name, header, body field or language value.
 */
function validateSinglePlanIntent(
  document: CompiledDocument,
  plan: CompiledOperationPlan,
  intent: RequestIntent,
): PlanValidation {
  if (intent.method !== 'GET' && intent.method !== 'POST') {
    return denied('method', 'Only GET or POST is permitted.');
  }
  if (intent.method !== plan.method) {
    return denied('method', 'The request method is outside the reviewed plan.');
  }
  const parsed = parseIntentUrl(intent.url);
  if (!parsed.ok) return denied('url', parsed.reason);
  const url = parsed.value;
  if (!originMatches(plan.origins, url)) {
    return denied('origin', 'The request origin is outside the reviewed plan.');
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!hostMatches(document.domains, host)) {
    return denied('domain', 'The request host is not declared.');
  }
  if (!plan.paths.some((template) => matchesPathTemplate(url.pathname, template))) {
    return denied('path', 'The request path is outside the reviewed plan.');
  }
  const names = [...url.searchParams.keys()];
  let undeclaredCacheBusters = 0;
  for (const name of names) {
    const grant = plan.query.get(name);
    if (
      grant === undefined &&
      undeclaredCacheBusters === 0 &&
      isCacheBuster(plan.name, name, queryValues(url, name))
    ) {
      undeclaredCacheBusters += 1;
      continue;
    }
    if (grant === undefined) return denied('query', 'A query parameter is not declared.');
    const values = queryValues(url, name);
    if (
      values.length > (grant.language ? PLAN_LIMITS.languageValues : PLAN_LIMITS.repeatedValues)
    ) {
      return denied('query', 'A query parameter has too many values.');
    }
    if (!grant.dynamic) {
      if (values.length > grant.literalValues.length) {
        return denied('query', 'A query parameter is repeated.');
      }
      for (const value of values) {
        if (!grant.literalValues.includes(value)) {
          return denied('query', 'A query parameter changed its reviewed value.');
        }
      }
    }
  }
  const genreFailure = validateGenreConstraints(plan, url);
  if (genreFailure !== undefined) return genreFailure;

  const headers = intent.headers ?? {};
  if (!headerIntentIsSafe(headers)) return denied('header', 'A request header is invalid.');
  for (const [rawName, rawValue] of Object.entries(headers)) {
    const name = rawName.toLowerCase();
    if (name === 'content-type') {
      if (
        plan.method !== 'POST' ||
        plan.body === undefined ||
        rawValue.trim().toLowerCase() !== plan.body.contentType
      ) {
        return denied('header', 'The request content type is not permitted.');
      }
      continue;
    }
    if (!plan.headers.includes(name)) {
      return denied('header', 'A request header is not declared.');
    }
  }
  const language = plan.language;
  if (language !== undefined) {
    const values = queryValues(url, language.queryParam);
    if (values.length < language.min || values.length > language.max) {
      return denied('language', 'A language parameter has an invalid value count.');
    }
    for (const value of values) {
      if (value.length > 35 || !WIRE_LANGUAGE.test(value)) {
        return denied('language', 'A language value is not a bounded wire code.');
      }
    }
  }
  if (intent.contentType !== undefined) {
    if (
      plan.method !== 'POST' ||
      plan.body === undefined ||
      intent.contentType.trim().toLowerCase() !== plan.body.contentType
    ) {
      return denied('body', 'The request content type does not match the reviewed plan.');
    }
  }
  if (plan.method === 'GET') {
    if (intent.body !== undefined) {
      return denied('body', 'A GET operation may not carry a request body.');
    }
    return { ok: true, url, method: 'GET' };
  }
  if (plan.body === undefined) {
    if (intent.body !== undefined && intent.body !== '') {
      return denied('body', 'This POST operation does not allow a request body.');
    }
    return { ok: true, url, method: 'POST' };
  }
  if (typeof intent.body !== 'string') {
    return denied('body', 'This POST operation requires its reviewed body.');
  }
  const validatedBody = validateBodyIntent(plan.body, intent.body);
  if (!validatedBody.ok) return denied('body', validatedBody.reason);
  return {
    ok: true,
    url,
    method: 'POST',
    body: validatedBody.value,
    contentType: plan.body.contentType,
  };
}

/**
 * Independently re-checks one request intent against one compiled plan. For an
 * explicit multi-step operation, the intent must satisfy one declared step's
 * complete plan (method/path/origin/query/header/language), never a cross-step
 * mix. The policy registry selects and returns that matched step plan.
 */
export function validatePlanIntent(
  document: CompiledDocument,
  plan: CompiledOperationPlan,
  intent: RequestIntent,
): PlanValidation {
  if (plan.steps === undefined) return validateSinglePlanIntent(document, plan, intent);
  let best: { readonly constraint: PlanConstraint; readonly reason: string } | undefined;
  for (const step of plan.steps) {
    const validation = validateSinglePlanIntent(document, step, intent);
    if (validation.ok) return validation;
    if (
      best === undefined ||
      CONSTRAINT_RANK[validation.constraint] > CONSTRAINT_RANK[best.constraint]
    ) {
      best = { constraint: validation.constraint, reason: validation.reason };
    }
  }
  return denied(best?.constraint ?? 'origin', best?.reason ?? 'no_request_step_matches');
}

/** True when a reviewed plan's response content type is allowed. */
export function contentTypeAllowed(patterns: readonly string[], header: string | null): boolean {
  if (patterns.length === 0) return true;
  if (header === null) return false;
  const mediaType = header.split(';')[0]?.trim().toLowerCase() ?? '';
  if (mediaType.length === 0) return false;
  const slash = mediaType.indexOf('/');
  if (slash <= 0) return false;
  const type = mediaType.slice(0, slash);
  for (const pattern of patterns) {
    if (pattern === '*/*' || pattern === mediaType) return true;
    if (pattern.endsWith('/*') && pattern.slice(0, -2) === type) return true;
  }
  return false;
}

export type RedirectMatch =
  | { readonly ok: true; readonly contentTypes: readonly string[] }
  | { readonly ok: false; readonly reason: string };

/**
 * Checks one redirect hop. Same-plan hops are allowed; a cross-origin hop must
 * match an explicit reviewed redirect edge, so a CDN or signed URL is never
 * followed merely because its host is declared somewhere else in the document.
 */
export function matchRedirect(
  document: CompiledDocument,
  activePlan: CompiledOperationPlan,
  currentHost: string,
  nextRaw: string,
): RedirectMatch {
  // Never replay or downgrade a POST request across a redirect hop.
  if (activePlan.method !== 'GET') {
    return { ok: false, reason: 'post_redirect_refused' };
  }
  const parsed = parseIntentUrl(nextRaw);
  if (!parsed.ok) return { ok: false, reason: parsed.reason };
  const url = parsed.value;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (!hostMatches(document.domains, host)) {
    return { ok: false, reason: 'domain' };
  }
  const sameOrigin = originMatches(activePlan.origins, url);
  if (sameOrigin) {
    const same = validatePlanIntent(document, activePlan, {
      url: nextRaw,
      method: 'GET',
    });
    if (same.ok) return { ok: true, contentTypes: activePlan.contentTypes };
  }
  for (const edge of document.redirects) {
    if (!hostMatches([edge.from], currentHost)) continue;
    if (!hostMatches([edge.toOrigins[0]?.slice('https://'.length) ?? ''], host)) continue;
    if (url.search.length > 0) continue;
    if (!edge.paths.some((template) => matchesPathTemplate(url.pathname, template))) continue;
    return {
      ok: true,
      contentTypes: edge.contentTypes.length > 0 ? edge.contentTypes : activePlan.contentTypes,
    };
  }
  return { ok: false, reason: 'not_declared' };
}
