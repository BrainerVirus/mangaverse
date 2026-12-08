/**
 * A small, bounded JSON parser.
 *
 * The engine may not call `JSON.parse` because a malformed body throws, and the
 * repo forbids a new `try/catch` (docs/overhaul/01-engineering-rules.md E1).
 * This parser is iterative in grammar, bounded by the response size and the
 * container depth limit, and returns a Result instead of throwing.
 */
export interface JsonParseFailure {
  readonly ok: false;
  readonly reason: 'invalid' | 'too_large';
  readonly offset: number;
}

export type JsonParseResult = { readonly ok: true; readonly value: unknown } | JsonParseFailure;

const MAX_DEPTH = 64;

interface ParserState {
  readonly text: string;
  index: number;
  failed: boolean;
}

export function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function isWhitespace(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d;
}

function skipWhitespace(state: ParserState): void {
  while (state.index < state.text.length) {
    const code = state.text.charCodeAt(state.index);
    if (!isWhitespace(code)) return;
    state.index += 1;
  }
}

function fail(state: ParserState): undefined {
  state.failed = true;
  return undefined;
}

function isDigit(code: number): boolean {
  return code >= 0x30 && code <= 0x39;
}

function hexValue(code: number): number {
  if (code >= 0x30 && code <= 0x39) return code - 0x30;
  if (code >= 0x41 && code <= 0x46) return code - 0x41 + 10;
  if (code >= 0x61 && code <= 0x66) return code - 0x61 + 10;
  return -1;
}

function parseString(state: ParserState): string | undefined {
  const text = state.text;
  // The caller verified the opening quote.
  state.index += 1;
  const parts: string[] = [];
  let chunkStart = state.index;
  while (state.index < text.length) {
    const code = text.charCodeAt(state.index);
    if (code === 0x22) {
      parts.push(text.slice(chunkStart, state.index));
      state.index += 1;
      return parts.join('');
    }
    if (code === 0x5c) {
      parts.push(text.slice(chunkStart, state.index));
      state.index += 1;
      if (state.index >= text.length) return fail(state);
      const escape = text.charCodeAt(state.index);
      state.index += 1;
      if (escape === 0x22) parts.push('"');
      else if (escape === 0x5c) parts.push('\\');
      else if (escape === 0x2f) parts.push('/');
      else if (escape === 0x62) parts.push('\b');
      else if (escape === 0x66) parts.push('\f');
      else if (escape === 0x6e) parts.push('\n');
      else if (escape === 0x72) parts.push('\r');
      else if (escape === 0x74) parts.push('\t');
      else if (escape === 0x75) {
        if (state.index + 4 > text.length) return fail(state);
        let unit = 0;
        for (let offset = 0; offset < 4; offset += 1) {
          const digit = hexValue(text.charCodeAt(state.index + offset));
          if (digit < 0) return fail(state);
          unit = unit * 16 + digit;
        }
        state.index += 4;
        parts.push(String.fromCharCode(unit));
      } else {
        return fail(state);
      }
      chunkStart = state.index;
      continue;
    }
    if (code < 0x20) return fail(state);
    state.index += 1;
  }
  return fail(state);
}

function parseNumber(state: ParserState): number | undefined {
  const text = state.text;
  const start = state.index;
  if (text.charCodeAt(state.index) === 0x2d) state.index += 1;
  if (state.index >= text.length) return fail(state);
  const first = text.charCodeAt(state.index);
  if (first === 0x30) {
    state.index += 1;
  } else if (first >= 0x31 && first <= 0x39) {
    state.index += 1;
    while (state.index < text.length && isDigit(text.charCodeAt(state.index))) {
      state.index += 1;
    }
  } else {
    return fail(state);
  }
  if (state.index < text.length && text.charCodeAt(state.index) === 0x2e) {
    state.index += 1;
    if (state.index >= text.length || !isDigit(text.charCodeAt(state.index))) {
      return fail(state);
    }
    while (state.index < text.length && isDigit(text.charCodeAt(state.index))) {
      state.index += 1;
    }
  }
  if (state.index < text.length) {
    const exponent = text.charCodeAt(state.index);
    if (exponent === 0x65 || exponent === 0x45) {
      state.index += 1;
      if (state.index < text.length) {
        const sign = text.charCodeAt(state.index);
        if (sign === 0x2b || sign === 0x2d) state.index += 1;
      }
      if (state.index >= text.length || !isDigit(text.charCodeAt(state.index))) {
        return fail(state);
      }
      while (state.index < text.length && isDigit(text.charCodeAt(state.index))) {
        state.index += 1;
      }
    }
  }
  const value = Number(text.slice(start, state.index));
  return Number.isFinite(value) ? value : fail(state);
}

function parseArray(state: ParserState, depth: number): unknown {
  state.index += 1;
  const out: unknown[] = [];
  skipWhitespace(state);
  if (state.text.charCodeAt(state.index) === 0x5d) {
    state.index += 1;
    return out;
  }
  while (!state.failed) {
    const value = parseValue(state, depth + 1);
    if (state.failed) return undefined;
    out.push(value);
    skipWhitespace(state);
    const code = state.text.charCodeAt(state.index);
    if (code === 0x2c) {
      state.index += 1;
      skipWhitespace(state);
      continue;
    }
    if (code === 0x5d) {
      state.index += 1;
      return out;
    }
    return fail(state);
  }
  return undefined;
}

function parseObject(state: ParserState, depth: number): unknown {
  state.index += 1;
  const out: Record<string, unknown> = {};
  skipWhitespace(state);
  if (state.text.charCodeAt(state.index) === 0x7d) {
    state.index += 1;
    return out;
  }
  while (!state.failed) {
    skipWhitespace(state);
    if (state.text.charCodeAt(state.index) !== 0x22) return fail(state);
    const key = parseString(state);
    if (state.failed || key === undefined) return undefined;
    skipWhitespace(state);
    if (state.text.charCodeAt(state.index) !== 0x3a) return fail(state);
    state.index += 1;
    const value = parseValue(state, depth + 1);
    if (state.failed) return undefined;
    // defineProperty keeps a `__proto__` key inert instead of replacing the object's prototype.
    Object.defineProperty(out, key, {
      value,
      enumerable: true,
      configurable: true,
      writable: true,
    });
    skipWhitespace(state);
    const code = state.text.charCodeAt(state.index);
    if (code === 0x2c) {
      state.index += 1;
      continue;
    }
    if (code === 0x7d) {
      state.index += 1;
      return out;
    }
    return fail(state);
  }
  return undefined;
}

function parseValue(state: ParserState, depth: number): unknown {
  if (depth > MAX_DEPTH) return fail(state);
  skipWhitespace(state);
  if (state.index >= state.text.length) return fail(state);
  const code = state.text.charCodeAt(state.index);
  if (code === 0x7b) return parseObject(state, depth);
  if (code === 0x5b) return parseArray(state, depth);
  if (code === 0x22) return parseString(state);
  if (code === 0x2d || isDigit(code)) return parseNumber(state);
  if (state.text.startsWith('true', state.index)) {
    state.index += 4;
    return true;
  }
  if (state.text.startsWith('false', state.index)) {
    state.index += 5;
    return false;
  }
  if (state.text.startsWith('null', state.index)) {
    state.index += 4;
    return null;
  }
  return fail(state);
}

/**
 * Parses `text` as JSON, refusing bodies larger than `maxBytes` before doing
 * any work. Duplicate object keys keep the last value, as `JSON.parse` does.
 */
export function parseBoundedJson(text: string, maxBytes: number): JsonParseResult {
  const bytes = utf8ByteLength(text);
  if (bytes > maxBytes) return { ok: false, reason: 'too_large', offset: 0 };
  const state: ParserState = { text, index: 0, failed: false };
  const value = parseValue(state, 0);
  skipWhitespace(state);
  if (state.failed || state.index !== text.length) {
    return { ok: false, reason: 'invalid', offset: state.index };
  }
  return { ok: true, value };
}
