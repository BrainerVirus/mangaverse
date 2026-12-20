import {
  createAppError,
  err,
  ok,
  parseBoundedJson,
  providerDomainsAllowHost,
  readOnlyGraphqlDocumentProblem,
  type AppResult,
} from '@app/shared';
import {
  PROVIDER_BODY_CONTENT_TYPES,
  PROVIDER_TRANSPORT_MAX_BODY_BYTES,
  type ProviderOperationPlan,
  type ProviderOperationTransport,
  type ProviderParamSpec,
  type ProviderTransportBody,
  type ProviderTransportMethod,
  type ProviderTransportState,
} from '@app/platform';

import type { ProviderAllowlistEntry } from './provider-allowlist.js';

/**
 * Main-process enforcement of a recipe's reviewed v2 transport policy (S14b).
 * The renderer host validates the same fields before it sends IPC, but main is
 * the authority: a raw IPC call cannot widen the method, URL shape, headers,
 * content type, body shape or state declaration beyond the registered snapshot.
 */

export interface IncomingProviderRequest {
  readonly url: string;
  readonly method?: string | undefined;
  readonly headers?: Readonly<Record<string, string>> | undefined;
  readonly body?: string | undefined;
  readonly operation?: string | undefined;
  readonly stepIndex?: number | undefined;
}

export interface AuthorizedProviderRequest {
  readonly operation?: string;
  readonly method: ProviderTransportMethod;
  readonly url: URL;
  readonly headers: Record<string, string>;
  readonly body?: string;
  readonly state?: ProviderTransportState;
}

function denied(message: string): AppResult<never> {
  return err(createAppError({ code: 'network.request-denied', message, retryable: false }));
}

const HOST_OWNED_HEADERS = new Set([
  'authorization',
  'content-type',
  'cookie',
  'host',
  'origin',
  'proxy-authorization',
  'referer',
]);

const LEGACY_HEADERS = new Set(['accept', 'accept-language', 'user-agent']);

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

const TEMPLATE_PLACEHOLDER = /\{[A-Za-z_][A-Za-z0-9_]*\}/g;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesPathTemplate(actualPathname: string, templatePath: string): boolean {
  const actualSegments = actualPathname.split('/');
  const templateSegments = (templatePath === '' ? '/' : templatePath).split('/');
  if (actualSegments.length !== templateSegments.length) return false;
  for (let index = 0; index < templateSegments.length; index += 1) {
    const templateSegment = templateSegments[index] ?? '';
    const actualSegment = actualSegments[index] ?? '';
    let pattern = '^';
    let last = 0;
    for (const match of templateSegment.matchAll(TEMPLATE_PLACEHOLDER)) {
      const at = match.index ?? 0;
      pattern += escapeRegExp(templateSegment.slice(last, at)) + '[^/]+';
      last = at + match[0].length;
    }
    pattern += escapeRegExp(templateSegment.slice(last)) + '$';
    if (!new RegExp(pattern).test(actualSegment)) return false;
    if (actualSegment.length > 0 && !decodedSegmentIsSafe(actualSegment)) return false;
  }
  return true;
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

function parseProviderUrl(raw: string): AppResult<URL> {
  if (raw.length === 0 || raw.length > 4096)
    return denied('The request URL is missing or too long.');
  if (hasRawUrlForbidden(raw))
    return denied('The request URL may not contain controls or whitespace.');
  if (raw.includes('#')) return denied('The request URL may not carry a fragment.');
  if (raw.includes('\\')) return denied('The request URL may not contain a backslash.');
  const queryStart = raw.indexOf('?');
  if (queryStart >= 0 && raw.slice(queryStart + 1).includes(';')) {
    return denied('The request query may not contain a semicolon.');
  }
  if (!URL.canParse(raw)) return denied('The request URL is invalid.');
  const url = new URL(raw);
  if (url.protocol !== 'https:') return denied('The request URL must be https.');
  if (url.username !== '' || url.password !== '') {
    return denied('The request URL may not carry credentials.');
  }
  if (url.port !== '') return denied('The request URL must use the default https port.');
  if (url.hash !== '') return denied('The request URL may not carry a fragment.');
  for (const [name, value] of url.searchParams.entries()) {
    if (!queryPartIsSafe(name) || !queryPartIsSafe(value)) {
      return denied('The request query may not carry controls, semicolons or separators.');
    }
  }
  return ok(url);
}

function validatePolicyUrl(
  plan: ProviderOperationTransport,
  url: URL,
  entry: ProviderAllowlistEntry,
): AppResult<void> {
  const template = templateInfo(plan.url);
  if (template === undefined) return denied('The operation plan URL is invalid.');
  if (url.origin !== template.origin) {
    return denied('The request origin is outside the declared operation plan.');
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const allowedHost = entry.domains.some((pattern) => {
    if (pattern.startsWith('*.')) {
      const suffix = pattern.slice(2);
      return host === suffix || host.endsWith(`.${suffix}`);
    }
    return host === pattern || host.endsWith(`.${pattern}`);
  });
  if (!allowedHost) return denied('The request host is not declared by the provider.');
  if (!matchesPathTemplate(url.pathname, template.path)) {
    return denied('The request path is outside the declared operation plan.');
  }
  const grants = plan.query ?? {};
  const valuesByName = new Map<string, string[]>();
  for (const [name, value] of url.searchParams.entries()) {
    const existing = valuesByName.get(name) ?? [];
    existing.push(value);
    valuesByName.set(name, existing);
  }
  for (const [name, values] of valuesByName) {
    const grant = grants[name];
    if (grant === undefined) {
      return denied(`The query parameter "${name}" is not declared.`);
    }
    const maxValues = grant.maxValues ?? 16;
    if (values.length > maxValues) {
      return denied(`The query parameter "${name}" has too many values.`);
    }
    if (grant.dynamic !== true) {
      const literals = grant.literalValues ?? [];
      if (values.length > literals.length) {
        return denied(`The query parameter "${name}" is repeated.`);
      }
      const literalSet = new Set(literals);
      for (const value of values) {
        if (!literalSet.has(value)) {
          return denied(`The query parameter "${name}" changed its value.`);
        }
      }
    }
  }
  return ok(undefined);
}

function checkHeaderName(name: string): boolean {
  return /^[A-Za-z0-9-]{1,64}$/.test(name);
}

function checkHeaderValue(value: string): boolean {
  if (value.length > 1024) return false;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return false;
  }
  return true;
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

function stringParamProblem(
  spec: ProviderParamSpec | undefined,
  value: string,
): string | undefined {
  if (spec === undefined) return 'references an undeclared param';
  if (spec.type === 'string') {
    if (spec.minLength !== undefined && value.length < spec.minLength) return 'is too short';
    if (spec.maxLength !== undefined && value.length > spec.maxLength) return 'is too long';
    if (spec.enum !== undefined && !spec.enum.includes(value)) return 'is outside its enum';
    return undefined;
  }
  if (spec.type === 'integer') {
    if (!/^-?\d{1,16}$/.test(value)) return 'is not an integer';
    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed)) return 'is not a safe integer';
    if (spec.min !== undefined && parsed < spec.min) return 'is too small';
    if (spec.max !== undefined && parsed > spec.max) return 'is too large';
    if (spec.enum !== undefined && !spec.enum.includes(parsed)) return 'is outside its enum';
    return undefined;
  }
  if (value !== 'true' && value !== 'false') return 'is not a boolean';
  if (spec.enum !== undefined && !spec.enum.includes(value === 'true'))
    return 'is outside its enum';
  return undefined;
}

function typedParamProblem(
  spec: ProviderParamSpec | undefined,
  value: unknown,
): string | undefined {
  if (spec === undefined) return 'references an undeclared param';
  if (spec.type === 'string') {
    if (typeof value !== 'string') return 'must be a string';
    return stringParamProblem(spec, value);
  }
  if (spec.type === 'integer') {
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) return 'must be an integer';
    if (spec.min !== undefined && value < spec.min) return 'is too small';
    if (spec.max !== undefined && value > spec.max) return 'is too large';
    if (spec.enum !== undefined && !spec.enum.includes(value)) return 'is outside its enum';
    return undefined;
  }
  if (typeof value !== 'boolean') return 'must be a boolean';
  if (spec.enum !== undefined && !spec.enum.includes(value)) return 'is outside its enum';
  return undefined;
}

type BodyFieldResult =
  | { readonly ok: true; readonly value: string | number | boolean }
  | { readonly ok: false; readonly message: string };

function bodyFieldValue(
  fieldName: string,
  declaration: unknown,
  value: unknown,
  params: Readonly<Record<string, ProviderParamSpec>>,
): BodyFieldResult {
  if (isPlainRecord(declaration) && typeof declaration['param'] === 'string') {
    const problem = typedParamProblem(params[declaration['param']], value);
    if (problem !== undefined)
      return { ok: false, message: `Body field "${fieldName}" ${problem}.` };
    return { ok: true, value: value as string | number | boolean };
  }
  if (typeof declaration === 'string') {
    return typeof value === 'string' && value === declaration
      ? { ok: true, value: declaration }
      : { ok: false, message: `Body field "${fieldName}" changed its literal value.` };
  }
  if (typeof declaration === 'number') {
    return typeof value === 'number' && value === declaration
      ? { ok: true, value: declaration }
      : { ok: false, message: `Body field "${fieldName}" changed its literal value.` };
  }
  if (typeof declaration === 'boolean') {
    return typeof value === 'boolean' && value === declaration
      ? { ok: true, value: declaration }
      : { ok: false, message: `Body field "${fieldName}" changed its literal value.` };
  }
  return { ok: false, message: `Body field "${fieldName}" has an unsupported declaration.` };
}

function validateBody(
  bodyDeclaration: ProviderTransportBody,
  body: string,
  params: Readonly<Record<string, ProviderParamSpec>>,
): AppResult<string> {
  if (Buffer.byteLength(body, 'utf8') > PROVIDER_TRANSPORT_MAX_BODY_BYTES) {
    return denied('The request body is too large.');
  }
  if (bodyDeclaration.kind === 'form') {
    const declaredNames = Object.keys(bodyDeclaration.fields);
    const parsed = new URLSearchParams(body);
    const seen = new Set<string>();
    const values = new Map<string, string>();
    for (const [name, value] of parsed.entries()) {
      if (seen.has(name)) return denied(`Form body field "${name}" is repeated.`);
      seen.add(name);
      values.set(name, value);
    }
    const keys = sameKeys([...seen], declaredNames);
    if (!keys.ok) {
      if (keys.extra.length > 0) {
        return denied(`Form body field "${keys.extra[0]}" is not declared.`);
      }
      return denied(`Form body field "${keys.missing[0]}" is missing.`);
    }
    const canonical = new URLSearchParams();
    for (const name of declaredNames) {
      const field = bodyDeclaration.fields[name]!;
      const value = values.get(name) ?? '';
      if (isPlainRecord(field) && typeof field['param'] === 'string') {
        const problem = stringParamProblem(params[field['param']], value);
        if (problem !== undefined) return denied(`Form body field "${name}" ${problem}.`);
        canonical.append(name, value);
      } else {
        const expected = String(field);
        if (value !== expected) {
          return denied(`Form body field "${name}" changed its literal value.`);
        }
        canonical.append(name, expected);
      }
    }
    return ok(canonical.toString());
  }
  if (bodyDeclaration.kind === 'graphql') {
    const documentProblem = readOnlyGraphqlDocumentProblem(
      bodyDeclaration.document,
      bodyDeclaration.operationName,
    );
    if (documentProblem !== undefined) {
      return denied(`GraphQL document ${documentProblem}.`);
    }
  }
  const parsedBody = parseBoundedJson(body, PROVIDER_TRANSPORT_MAX_BODY_BYTES);
  if (!parsedBody.ok) {
    return denied(
      bodyDeclaration.kind === 'graphql'
        ? 'GraphQL body is not valid JSON.'
        : 'JSON body is not valid JSON.',
    );
  }
  const parsedJson: unknown = parsedBody.value;
  if (!isPlainRecord(parsedJson)) {
    return denied(
      bodyDeclaration.kind === 'graphql'
        ? 'GraphQL body must be a JSON object.'
        : 'JSON body must be an object.',
    );
  }
  if (bodyDeclaration.kind === 'json') {
    const declaredNames = Object.keys(bodyDeclaration.fields);
    const keys = sameKeys(Object.keys(parsedJson), declaredNames);
    if (!keys.ok) {
      if (keys.extra.length > 0) {
        return denied(`JSON body field "${keys.extra[0]}" is not declared.`);
      }
      return denied(`JSON body field "${keys.missing[0]}" is missing.`);
    }
    const canonical: Record<string, string | number | boolean> = {};
    for (const name of declaredNames) {
      const result = bodyFieldValue(name, bodyDeclaration.fields[name], parsedJson[name], params);
      if (!result.ok) return denied(result.message);
      canonical[name] = result.value;
    }
    return ok(JSON.stringify(canonical));
  }
  const allowedKeys = new Set(['operationName', 'query', 'variables']);
  for (const key of Object.keys(parsedJson)) {
    if (!allowedKeys.has(key)) {
      return denied(`GraphQL body field "${key}" is not allowed.`);
    }
  }
  if (parsedJson['operationName'] !== bodyDeclaration.operationName) {
    return denied('GraphQL operationName changed.');
  }
  if (parsedJson['query'] !== bodyDeclaration.document) {
    return denied('GraphQL query document changed.');
  }
  const declaredNames = Object.keys(bodyDeclaration.variables ?? {});
  const rawVariables = parsedJson['variables'];
  if (bodyDeclaration.variables === undefined) {
    if (rawVariables !== undefined) return denied('GraphQL variables were not declared.');
  } else {
    if (!isPlainRecord(rawVariables)) {
      return denied('GraphQL variables must be an object.');
    }
    const keys = sameKeys(Object.keys(rawVariables), declaredNames);
    if (!keys.ok) {
      if (keys.extra.length > 0) {
        return denied(`GraphQL variable "${keys.extra[0]}" is not declared.`);
      }
      return denied(`GraphQL variable "${keys.missing[0]}" is missing.`);
    }
  }
  const canonicalVariables: Record<string, string | number | boolean> = {};
  if (bodyDeclaration.variables !== undefined) {
    for (const name of declaredNames) {
      const result = bodyFieldValue(
        name,
        bodyDeclaration.variables[name],
        (rawVariables as Record<string, unknown>)[name],
        params,
      );
      if (!result.ok) return denied(result.message);
      canonicalVariables[name] = result.value;
    }
  }
  return ok(
    JSON.stringify({
      operationName: bodyDeclaration.operationName,
      query: bodyDeclaration.document,
      ...(bodyDeclaration.variables !== undefined ? { variables: canonicalVariables } : {}),
    }),
  );
}

function refererFromSource(sourceUrl: string | undefined): string | undefined {
  if (sourceUrl === undefined || !URL.canParse(sourceUrl)) return undefined;
  const parsed = new URL(sourceUrl);
  if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '') {
    return undefined;
  }
  const pathname = parsed.pathname === '' ? '/' : parsed.pathname;
  return `${parsed.origin}${pathname}`;
}

/**
 * Validates the host-derived per-page Referer on a main-process image store
 * call. The renderer may only name the root of an origin its provider declares
 * in the manifest; any other value is refused rather than sent to the image
 * host. Absent means no Referer header, unchanged from providers that do not
 * opt in.
 */
export function authorizePageReferer(
  entry: ProviderAllowlistEntry | undefined,
  referer: string | undefined,
): AppResult<string | undefined> {
  if (referer === undefined) return ok(undefined);
  if (referer.length === 0 || referer.length > 4096) {
    return denied('The page referer is missing or too long.');
  }
  if (hasRawUrlForbidden(referer)) {
    return denied('The page referer may not contain controls or whitespace.');
  }
  if (referer.includes('#') || referer.includes('\\')) {
    return denied('The page referer may not carry a fragment or backslash.');
  }
  if (!URL.canParse(referer)) return denied('The page referer is invalid.');
  const parsed = new URL(referer);
  if (parsed.protocol !== 'https:') return denied('The page referer must be https.');
  if (parsed.username !== '' || parsed.password !== '') {
    return denied('The page referer may not carry credentials.');
  }
  if (parsed.port !== '') return denied('The page referer must use the default https port.');
  if (parsed.pathname !== '/' || parsed.search !== '' || parsed.hash !== '') {
    return denied('The page referer must be the declared origin root.');
  }
  if (entry === undefined) {
    return denied('The provider has no declared domains for a page referer.');
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (!providerDomainsAllowHost(entry.domains, host)) {
    return denied('The page referer origin is not declared by the provider.');
  }
  return ok(`${parsed.origin}/`);
}

function authorizeHeaders(
  entry: ProviderAllowlistEntry,
  request: IncomingProviderRequest,
  plan: ProviderOperationTransport | undefined,
  expectedContentType: string | undefined,
  options: { readonly userAgent: string },
): AppResult<Record<string, string>> {
  const callerHeaders = request.headers ?? {};
  const normalized: Record<string, string> = {};
  for (const [rawName, value] of Object.entries(callerHeaders)) {
    if (!checkHeaderName(rawName) || !checkHeaderValue(value)) {
      return denied('A request header name or value is invalid.');
    }
    const name = rawName.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(normalized, name)) {
      return denied(`The request header "${name}" appears more than once.`);
    }
    normalized[name] = value;
  }
  const headers: Record<string, string> = {};
  if (plan === undefined) {
    for (const [name, value] of Object.entries(normalized)) {
      if (HOST_OWNED_HEADERS.has(name) || !LEGACY_HEADERS.has(name)) {
        return denied(`The request header "${name}" is not allowed.`);
      }
      if (name === 'user-agent') continue;
      headers[name] = value;
    }
    headers['user-agent'] = options.userAgent;
    return ok(headers);
  }
  if (expectedContentType !== undefined) {
    const provided = normalized['content-type'];
    if (provided === undefined || provided.trim().toLowerCase() !== expectedContentType) {
      return denied('The request content type is not permitted for this operation.');
    }
  }
  const declared = new Map(
    Object.entries(plan.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]),
  );
  const contextHeaders = new Set(plan.contextHeaders ?? []);
  for (const [name, value] of Object.entries(normalized)) {
    if (name === 'content-type') {
      if (expectedContentType === undefined || value.trim().toLowerCase() !== expectedContentType) {
        return denied('The request content type is not permitted for this operation.');
      }
      continue;
    }
    if (name === 'user-agent') {
      if (!declared.has('user-agent') && !contextHeaders.has('user-agent')) {
        return denied('The request header "user-agent" is not declared.');
      }
      continue;
    }
    if (HOST_OWNED_HEADERS.has(name)) {
      return denied(`The request header "${name}" is host-owned.`);
    }
    const expected = declared.get(name);
    if (expected === undefined) {
      return denied(`The request header "${name}" is not declared.`);
    }
    if (value !== expected) {
      return denied(`The request header "${name}" changed its value.`);
    }
    headers[name] = expected;
  }
  for (const [name, value] of declared) {
    if (name === 'user-agent') continue;
    if (headers[name] === undefined && normalized[name] !== undefined) headers[name] = value;
  }
  if (declared.has('user-agent') || contextHeaders.has('user-agent')) {
    headers['user-agent'] = options.userAgent;
  }
  if (expectedContentType !== undefined) headers['content-type'] = expectedContentType;
  for (const name of contextHeaders) {
    if (name === 'user-agent') {
      headers['user-agent'] = options.userAgent;
      continue;
    }
    if (name === 'origin') {
      headers['origin'] = request.url === undefined ? '' : new URL(request.url).origin;
      continue;
    }
    if (name === 'referer') {
      const referer = refererFromSource(entry.transport?.sourceUrl);
      if (referer === undefined) {
        return denied('The declared referrer context has no reviewed source URL.');
      }
      headers['referer'] = referer;
    }
  }
  return ok(headers);
}

/**
 * Validates one provider IPC request against the registered desktop policy.
 * Legacy code-provider entries without a recipe policy keep GET-only access to
 * their declared domains.
 */
export function authorizeProviderRequest(
  entry: ProviderAllowlistEntry,
  request: IncomingProviderRequest,
  options: { readonly userAgent: string },
): AppResult<AuthorizedProviderRequest> {
  const policy = entry.transport;
  if (policy === undefined) {
    const method = request.method ?? 'GET';
    if (method !== 'GET') {
      return denied('Only GET is allowed for this provider.');
    }
    if (request.body !== undefined && request.body !== '') {
      return denied('Only GET is allowed for this provider.');
    }
    const parsed = parseProviderUrl(request.url);
    if (!parsed.ok) return parsed;
    const headers = authorizeHeaders(entry, request, undefined, undefined, options);
    if (!headers.ok) return headers;
    return ok({
      method: 'GET',
      url: parsed.value,
      headers: headers.value,
    });
  }
  const operation = request.operation;
  if (typeof operation !== 'string' || operation.length === 0) {
    return denied('The request does not name a declared operation.');
  }
  const operationPlan: ProviderOperationPlan | undefined =
    policy.operations[operation as keyof typeof policy.operations];
  if (operationPlan === undefined) {
    return denied('The request operation is not declared.');
  }
  let plan: ProviderOperationTransport;
  if ('steps' in operationPlan) {
    const stepIndex = request.stepIndex;
    if (
      typeof stepIndex !== 'number' ||
      !Number.isSafeInteger(stepIndex) ||
      stepIndex < 0 ||
      stepIndex >= operationPlan.steps.length
    ) {
      return denied('The request step is outside the declared operation plan.');
    }
    plan = operationPlan.steps[stepIndex]!;
  } else {
    if (request.stepIndex !== undefined && request.stepIndex !== 0) {
      return denied('The request step is outside the declared operation plan.');
    }
    plan = operationPlan;
  }
  const method = (request.method ?? 'GET') as ProviderTransportMethod;
  if (method !== plan.method) {
    return denied('The request method is outside the declared operation plan.');
  }
  if (request.body !== undefined && method !== 'POST') {
    return denied('Only a POST operation may carry a request body.');
  }
  const parsed = parseProviderUrl(request.url);
  if (!parsed.ok) return parsed;
  const urlCheck = validatePolicyUrl(plan, parsed.value, entry);
  if (!urlCheck.ok) return urlCheck;
  const expectedContentType =
    method === 'POST' && plan.body !== undefined
      ? PROVIDER_BODY_CONTENT_TYPES[plan.body.kind]
      : undefined;
  if (method === 'POST') {
    if (plan.body === undefined) return denied('The POST operation does not declare a body.');
    if (typeof request.body !== 'string') return denied('A POST operation requires its body.');
  } else if (request.body !== undefined && request.body !== '') {
    return denied('Only POST operations may carry a request body.');
  }
  const headers = authorizeHeaders(entry, request, plan, expectedContentType, options);
  if (!headers.ok) return headers;
  let body: string | undefined;
  if (method === 'POST') {
    const validated = validateBody(plan.body!, request.body as string, plan.params ?? {});
    if (!validated.ok) return validated;
    body = validated.value;
  }
  return ok({
    operation,
    method,
    url: parsed.value,
    headers: headers.value,
    ...(body !== undefined ? { body } : {}),
    ...(plan.state !== undefined ? { state: plan.state } : {}),
  });
}
