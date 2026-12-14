import type { AppResult } from '@app/shared';
import { err, ok } from '@app/shared';

import { RECIPE_LIMITS } from './constants.js';
import { RECIPE_ERROR_CODES, recipeError, type RecipeErrorCode } from './errors.js';

/**
 * Shared URL-safety checks for worker-emitted request intents and host redirect
 * final URLs. They are intentionally stricter than `URL.canParse`: a recipe
 * request is a plain https URL with the default port, no credentials, no
 * fragment, no raw whitespace/control characters and no query semicolon/control
 * smuggling. Path shape is additionally matched against the operation template
 * by the host plan.
 */

const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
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

function invalidUrl(
  message: string,
  code: RecipeErrorCode = RECIPE_ERROR_CODES.grantDenied,
): AppResult<never> {
  return err(recipeError(code, message, { grant: 'path', field: 'url' }));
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
  // Residual percent-encoded sequences after repeated decoding cannot be
  // trusted for separators/controls (a literal `%25` has already become `%`).
  if (/%[0-9a-f]{2}/i.test(decoded)) return false;
  return true;
}

/** Parses one intent/final URL with the shared origin, query and fragment rules. */
export function parseRecipeIntentUrl(
  raw: unknown,
  code: RecipeErrorCode = RECIPE_ERROR_CODES.grantDenied,
): AppResult<URL> {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > RECIPE_LIMITS.urlLength) {
    return invalidUrl('A request URL is missing or too long.', code);
  }
  if (hasRawUrlForbidden(raw)) {
    return invalidUrl('A request URL may not contain whitespace or control characters.', code);
  }
  if (raw.includes('#')) {
    return invalidUrl('A request URL may not carry a fragment.', code);
  }
  if (raw.includes('\\')) {
    return invalidUrl('A request URL may not contain a backslash.', code);
  }
  if (queryPart(raw).includes(';')) {
    return invalidUrl('A request query may not contain a semicolon.', code);
  }
  if (!URL.canParse(raw)) return invalidUrl('A request URL is not a URL.', code);
  const url = new URL(raw);
  if (url.protocol !== 'https:') return invalidUrl('A request URL must be https.', code);
  if (url.username.length > 0 || url.password.length > 0) {
    return invalidUrl('A request URL may not carry credentials.', code);
  }
  if (url.port !== '') {
    return invalidUrl('A request URL must use the default https port.', code);
  }
  if (url.hash !== '') {
    return invalidUrl('A request URL may not carry a fragment.', code);
  }
  for (const [name, value] of url.searchParams.entries()) {
    if (!queryPartIsSafe(name) || !queryPartIsSafe(value)) {
      return invalidUrl(
        'A request query may not carry control characters, semicolons or separators.',
        code,
      );
    }
  }
  return ok(url);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function decodePathSegment(segment: string): string {
  // URLSearchParams decodes percent escapes without throwing; protect a literal
  // plus sign from form-style space conversion.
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
  // Residual percent-encoded separator/control after repeated decoding is
  // still suspicious (for example a second layer of `%252f`).
  if (/%[0-9a-f]{2}/i.test(decoded)) return false;
  return true;
}

/** Compares raw path segments against the template shape, then decodes safely. */
export function matchesRecipePathTemplate(actualPathname: string, templatePath: string): boolean {
  const actualSegments = actualPathname.split('/');
  const templateSegments = (templatePath === '' ? '/' : templatePath).split('/');
  if (actualSegments.length !== templateSegments.length) return false;
  for (let index = 0; index < templateSegments.length; index += 1) {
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
  return true;
}
