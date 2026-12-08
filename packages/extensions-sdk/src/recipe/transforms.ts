import type { RecipeTransformName } from './constants.js';

/**
 * The closed transform set. A transform takes the selected value and returns
 * either a new value or `undefined` ("not there"), never throws. No regular
 * expressions, no eval, no recipe-supplied code.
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

/** Applies one named transform; `undefined` means the transform could not produce a value. */
export function applyTransform(
  transform: RecipeTransformName,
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
