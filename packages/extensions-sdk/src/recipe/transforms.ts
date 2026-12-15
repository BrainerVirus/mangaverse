import type { AppResult } from '@app/shared';
import { err, ok } from '@app/shared';

import { RECIPE_LIMITS, type RecipeTransformNameV1 } from './constants.js';
import { RECIPE_ERROR_CODES, recipeError } from './errors.js';
import type { RecipeTransformV2 } from './schema.js';

/**
 * The closed transform set. A transform takes the selected value and returns
 * either a new value or `undefined` ("not there"), never throws. No regular
 * expressions, no eval, no recipe-supplied code.
 *
 * The v1 transforms keep their frozen behavior. The v2 additions (`path-segment`,
 * `split`, `replace`, `base64`, `base64-decode`) are pure, bounded in input/output
 * size and never touch the network or the filesystem.
 */

export interface TransformContext {
  /** Absolute base used by `absolute-url`; the request URL when the recipe omits one. */
  readonly baseUrl?: string;
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
};

function decodeCodePoint(body: string): string | undefined {
  const isHex = body.startsWith('x') || body.startsWith('X');
  const digits = isHex ? body.slice(1) : body;
  if (digits.length === 0 || digits.length > 8) return undefined;
  let value = 0;
  for (let index = 0; index < digits.length; index += 1) {
    const code = digits.charCodeAt(index);
    let digit: number;
    if (code >= 0x30 && code <= 0x39) digit = code - 0x30;
    else if (isHex && code >= 0x41 && code <= 0x46) digit = code - 0x41 + 10;
    else if (isHex && code >= 0x61 && code <= 0x66) digit = code - 0x61 + 10;
    else return undefined;
    value = value * (isHex ? 16 : 10) + digit;
  }
  if (value === 0 || value > 0x10ffff || (value >= 0xd800 && value <= 0xdfff)) {
    return undefined;
  }
  return String.fromCodePoint(value);
}

/** Decodes the HTML entities the app's sources actually emit; unknown ones stay literal. */
export function decodeEntities(value: string): string {
  const parts: string[] = [];
  let index = 0;
  while (index < value.length) {
    const amp = value.indexOf('&', index);
    if (amp < 0) {
      parts.push(value.slice(index));
      break;
    }
    parts.push(value.slice(index, amp));
    const semicolon = value.indexOf(';', amp + 1);
    if (semicolon < 0 || semicolon - amp > 12) {
      parts.push('&');
      index = amp + 1;
      continue;
    }
    const body = value.slice(amp + 1, semicolon);
    const decoded = body.startsWith('#')
      ? decodeCodePoint(body.slice(1))
      : NAMED_ENTITIES[body.toLowerCase()];
    if (decoded === undefined) {
      parts.push(value.slice(amp, semicolon + 1));
    } else {
      parts.push(decoded);
    }
    index = semicolon + 1;
  }
  return parts.join('');
}

function findClosingTag(lower: string, start: number, tag: string): number {
  const needle = `</${tag}`;
  const found = lower.indexOf(needle, start);
  return found < 0 ? lower.length : found;
}

/**
 * Removes tags (including comments and script/style bodies) and decodes the
 * remaining entities. Linear in the input length.
 */
export function stripHtml(value: string): string {
  const lower = value.toLowerCase();
  const parts: string[] = [];
  let index = 0;
  while (index < value.length) {
    const open = value.indexOf('<', index);
    if (open < 0) {
      parts.push(value.slice(index));
      break;
    }
    parts.push(value.slice(index, open));
    if (value.startsWith('<!--', open)) {
      const close = value.indexOf('-->', open + 4);
      index = close < 0 ? value.length : close + 3;
      continue;
    }
    if (value.startsWith('</', open)) {
      const close = value.indexOf('>', open + 2);
      index = close < 0 ? value.length : close + 1;
      continue;
    }
    if (lower.startsWith('<script', open) || lower.startsWith('<style', open)) {
      const tag = lower.startsWith('<script', open) ? 'script' : 'style';
      const close = findClosingTag(lower, open, tag);
      const after = close < lower.length ? value.indexOf('>', close) : -1;
      index = after < 0 ? value.length : after + 1;
      continue;
    }
    const close = value.indexOf('>', open + 1);
    if (close < 0) break;
    index = close + 1;
  }
  return decodeEntities(parts.join('')).trim();
}

function toFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0) return undefined;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function toDateIso(value: unknown): string | undefined {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return undefined;
    // Unix timestamps below this threshold are seconds; above it, milliseconds.
    const millis = Math.abs(value) < 1_000_000_000_000 ? value * 1_000 : value;
    const date = new Date(millis);
    return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
  }
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0) return undefined;
  const millis = Date.parse(trimmed);
  return Number.isNaN(millis) ? undefined : new Date(millis).toISOString();
}

function toAbsoluteUrl(value: unknown, baseUrl: string | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0) return undefined;
  const absolute = URL.canParse(trimmed)
    ? new URL(trimmed)
    : baseUrl !== undefined && URL.canParse(trimmed, baseUrl)
      ? new URL(trimmed, baseUrl)
      : undefined;
  if (absolute === undefined) return undefined;
  if (absolute.protocol !== 'https:' && absolute.protocol !== 'http:') return undefined;
  if (absolute.username !== '' || absolute.password !== '') return undefined;
  return absolute.toString();
}

function toTrimmedText(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value).trim();
  return undefined;
}

/** Applies one frozen v1 named transform; `undefined` means no value. */
export function applyTransform(
  transform: RecipeTransformNameV1,
  value: unknown,
  context: TransformContext,
): unknown {
  switch (transform) {
    case 'trim':
      return toTrimmedText(value);
    case 'absolute-url':
      return toAbsoluteUrl(value, context.baseUrl);
    case 'number':
      return toFiniteNumber(value);
    case 'date-iso':
      return toDateIso(value);
    case 'strip-html':
      return typeof value === 'string' ? stripHtml(value) : undefined;
    case 'decode-entities':
      return typeof value === 'string' ? decodeEntities(value) : undefined;
  }
  return undefined;
}

function transformLimitError(
  transform: string,
  bound: 'input' | 'output',
  limit: number,
  size: number,
): AppResult<never> {
  return err(
    recipeError(
      RECIPE_ERROR_CODES.stringLimit,
      `Transform "${transform}" ${bound} exceeds ${limit} characters.`,
      { transform, bound, limit, size },
    ),
  );
}

function boundedStringResult(
  transform: string,
  value: unknown,
  extract: (text: string) => string | undefined,
): AppResult<unknown> {
  if (typeof value !== 'string') return ok(undefined);
  if (value.length > RECIPE_LIMITS.transformInputLength) {
    return transformLimitError(
      transform,
      'input',
      RECIPE_LIMITS.transformInputLength,
      value.length,
    );
  }
  const result = extract(value);
  if (result === undefined) return ok(undefined);
  if (result.length > RECIPE_LIMITS.transformOutputLength) {
    return transformLimitError(
      transform,
      'output',
      RECIPE_LIMITS.transformOutputLength,
      result.length,
    );
  }
  return ok(result);
}

function pathSegment(text: string, index: number): string | undefined {
  let path = text.trim();
  if (path.length === 0) return undefined;
  if (path.startsWith('https://') || path.startsWith('http://')) {
    if (!URL.canParse(path)) return undefined;
    path = new URL(path).pathname;
  } else {
    const query = path.indexOf('?');
    const fragment = path.indexOf('#');
    let cut = path.length;
    if (query >= 0 && query < cut) cut = query;
    if (fragment >= 0 && fragment < cut) cut = fragment;
    path = path.slice(0, cut);
  }
  let segmentIndex = 0;
  let start = 0;
  while (start <= path.length) {
    while (start < path.length && path.charCodeAt(start) === 0x2f) start += 1;
    if (start >= path.length) break;
    let end = start;
    while (end < path.length && path.charCodeAt(end) !== 0x2f) end += 1;
    if (segmentIndex === index) return path.slice(start, end);
    segmentIndex += 1;
    if (segmentIndex > index) break;
    start = end + 1;
  }
  return undefined;
}

function indexedSplit(text: string, separator: string, index: number): string | undefined {
  if (separator.length === 0) return undefined;
  let segmentIndex = 0;
  let start = 0;
  while (segmentIndex <= index) {
    const found = text.indexOf(separator, start);
    if (found < 0) {
      if (segmentIndex === index) return text.slice(start);
      return undefined;
    }
    if (segmentIndex === index) return text.slice(start, found);
    segmentIndex += 1;
    start = found + separator.length;
  }
  return undefined;
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function base64Encode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let out = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const b0 = bytes[index] ?? 0;
    const b1 = bytes[index + 1];
    const b2 = bytes[index + 2];
    const triple = (b0 << 16) | ((b1 ?? 0) << 8) | (b2 ?? 0);
    out += BASE64_ALPHABET.charAt((triple >> 18) & 63);
    out += BASE64_ALPHABET.charAt((triple >> 12) & 63);
    out += b1 === undefined ? '=' : BASE64_ALPHABET.charAt((triple >> 6) & 63);
    out += b2 === undefined ? '=' : BASE64_ALPHABET.charAt(triple & 63);
  }
  return out;
}

function base64Digit(code: number): number {
  if (code >= 0x41 && code <= 0x5a) return code - 0x41;
  if (code >= 0x61 && code <= 0x7a) return code - 0x61 + 26;
  if (code >= 0x30 && code <= 0x39) return code - 0x30 + 52;
  if (code === 0x2b || code === 0x2d) return 62;
  if (code === 0x2f || code === 0x5f) return 63;
  return -1;
}

function decodeUtf8Strict(bytes: readonly number[]): string | undefined {
  let out = '';
  let index = 0;
  while (index < bytes.length) {
    const b0 = bytes[index] ?? 0;
    if (b0 <= 0x7f) {
      out += String.fromCharCode(b0);
      index += 1;
      continue;
    }
    if (b0 >= 0xc2 && b0 <= 0xdf) {
      const b1 = bytes[index + 1];
      if (b1 === undefined || b1 < 0x80 || b1 > 0xbf) return undefined;
      out += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
      index += 2;
      continue;
    }
    if (b0 >= 0xe0 && b0 <= 0xef) {
      const b1 = bytes[index + 1];
      const b2 = bytes[index + 2];
      if (
        b1 === undefined ||
        b2 === undefined ||
        b1 < 0x80 ||
        b1 > 0xbf ||
        b2 < 0x80 ||
        b2 > 0xbf
      ) {
        return undefined;
      }
      if (b0 === 0xe0 && b1 < 0xa0) return undefined;
      if (b0 === 0xed && b1 >= 0xa0) return undefined;
      const codePoint = ((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f);
      out += String.fromCodePoint(codePoint);
      index += 3;
      continue;
    }
    if (b0 >= 0xf0 && b0 <= 0xf4) {
      const b1 = bytes[index + 1];
      const b2 = bytes[index + 2];
      const b3 = bytes[index + 3];
      if (
        b1 === undefined ||
        b2 === undefined ||
        b3 === undefined ||
        b1 < 0x80 ||
        b1 > 0xbf ||
        b2 < 0x80 ||
        b2 > 0xbf ||
        b3 < 0x80 ||
        b3 > 0xbf
      ) {
        return undefined;
      }
      if (b0 === 0xf0 && b1 < 0x90) return undefined;
      if (b0 === 0xf4 && b1 >= 0x90) return undefined;
      const codePoint =
        ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f);
      if (codePoint > 0x10ffff) return undefined;
      out += String.fromCodePoint(codePoint);
      index += 4;
      continue;
    }
    return undefined;
  }
  return out;
}

function base64Decode(raw: string): string | undefined {
  const text = raw.trim();
  let padding = 0;
  while (padding < text.length && text.charCodeAt(text.length - 1 - padding) === 0x3d) {
    padding += 1;
  }
  if (padding > 2) return undefined;
  const dataLength = text.length - padding;
  if (dataLength === 0) return undefined;
  if (dataLength % 4 === 1) return undefined;
  if (padding > 0 && (dataLength + padding) % 4 !== 0) return undefined;
  const digits: number[] = [];
  for (let index = 0; index < dataLength; index += 1) {
    const digit = base64Digit(text.charCodeAt(index));
    if (digit < 0) return undefined;
    digits.push(digit);
  }
  const bytes: number[] = [];
  for (let index = 0; index < digits.length; index += 4) {
    const c0 = digits[index] ?? 0;
    const c1 = digits[index + 1] ?? 0;
    const c2 = digits[index + 2];
    const c3 = digits[index + 3];
    if (c2 === undefined) {
      if ((c1 & 0x0f) !== 0) return undefined;
      bytes.push(((c0 << 2) | (c1 >> 4)) & 0xff);
    } else if (c3 === undefined) {
      if ((c2 & 0x03) !== 0) return undefined;
      bytes.push(((c0 << 2) | (c1 >> 4)) & 0xff, (((c1 & 0x0f) << 4) | (c2 >> 2)) & 0xff);
    } else {
      bytes.push(
        ((c0 << 2) | (c1 >> 4)) & 0xff,
        (((c1 & 0x0f) << 4) | (c2 >> 2)) & 0xff,
        (((c2 & 0x03) << 6) | c3) & 0xff,
      );
    }
  }
  return decodeUtf8Strict(bytes);
}

function replaceLiteral(
  text: string,
  pattern: string,
  replacement: string,
): { readonly text: string } | { readonly size: number } {
  // Replace every non-overlapping occurrence left to right in one pass. The
  // replacement is appended literally (no `$` expansion) and never rescanned.
  let size = 0;
  let index = 0;
  for (;;) {
    const found = text.indexOf(pattern, index);
    if (found < 0) {
      size += text.length - index;
      break;
    }
    size += found - index + replacement.length;
    index = found + pattern.length;
  }
  if (size > RECIPE_LIMITS.transformOutputLength) return { size };
  let out = '';
  index = 0;
  for (;;) {
    const found = text.indexOf(pattern, index);
    if (found < 0) {
      out += text.slice(index);
      break;
    }
    out += text.slice(index, found);
    out += replacement;
    index = found + pattern.length;
  }
  return { text: out };
}

function replaceResult(value: unknown, pattern: string, replacement: string): AppResult<unknown> {
  if (typeof value !== 'string') return ok(undefined);
  if (value.length > RECIPE_LIMITS.transformInputLength) {
    return transformLimitError(
      'replace',
      'input',
      RECIPE_LIMITS.transformInputLength,
      value.length,
    );
  }
  const replaced = replaceLiteral(value, pattern, replacement);
  if ('size' in replaced) {
    return transformLimitError(
      'replace',
      'output',
      RECIPE_LIMITS.transformOutputLength,
      replaced.size,
    );
  }
  return ok(replaced.text);
}

function applyDescriptorTransform(
  transform: Extract<RecipeTransformV2, { readonly name: string }>,
  value: unknown,
): AppResult<unknown> {
  if (transform.name === 'path-segment') {
    const index = transform.index ?? 0;
    return boundedStringResult('path-segment', value, (text) => pathSegment(text, index));
  }
  if (transform.name === 'split') {
    if (transform.separator.length === 0) return ok(undefined);
    return boundedStringResult('split', value, (text) =>
      indexedSplit(text, transform.separator, transform.index),
    );
  }
  if (transform.name === 'replace') {
    if (transform.pattern.length === 0) return ok(undefined);
    return replaceResult(value, transform.pattern, transform.replacement);
  }
  return ok(undefined);
}

/**
 * Applies one v2 transform (a frozen v1 name, a v2 zero-argument name or a
 * bounded descriptor). A value the transform cannot produce is `undefined`;
 * a bound violation is a typed `extensions.recipe.limit.string` failure.
 */
export function applyRecipeTransform(
  transform: RecipeTransformV2,
  value: unknown,
  context: TransformContext,
): AppResult<unknown> {
  if (typeof transform !== 'string') {
    return applyDescriptorTransform(transform, value);
  }
  switch (transform) {
    case 'trim':
      return ok(toTrimmedText(value));
    case 'absolute-url':
      return ok(toAbsoluteUrl(value, context.baseUrl));
    case 'number':
      return ok(toFiniteNumber(value));
    case 'date-iso':
      return ok(toDateIso(value));
    case 'strip-html':
      return ok(typeof value === 'string' ? stripHtml(value) : undefined);
    case 'decode-entities':
      return ok(typeof value === 'string' ? decodeEntities(value) : undefined);
    case 'path-segment':
      return boundedStringResult('path-segment', value, (text) => pathSegment(text, 0));
    case 'base64':
      return boundedStringResult('base64', value, base64Encode);
    case 'base64-decode':
      return boundedStringResult('base64-decode', value, base64Decode);
    default:
      return ok(undefined);
  }
}
