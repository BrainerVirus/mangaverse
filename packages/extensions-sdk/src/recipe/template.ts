/** `{name}` placeholder substitution shared by request URLs and map templates. */

export type TemplateParseResult =
  | { readonly ok: true; readonly names: readonly string[] }
  | { readonly ok: false; readonly reason: string; readonly at: number };

function isParamStart(code: number): boolean {
  return (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a) || code === 0x5f;
}

function isParamPart(code: number): boolean {
  return isParamStart(code) || (code >= 0x30 && code <= 0x39);
}

/** Finds every `{name}` placeholder; stray braces and empty names are errors. */
export function parseTemplate(template: string): TemplateParseResult {
  const names: string[] = [];
  const seen = new Set<string>();
  let index = 0;
  while (index < template.length) {
    const open = template.indexOf('{', index);
    if (open < 0) {
      const stray = template.indexOf('}', index);
      if (stray >= 0) return { ok: false, reason: 'stray }', at: stray };
      break;
    }
    const stray = template.indexOf('}', index);
    if (stray >= 0 && stray < open) return { ok: false, reason: 'stray }', at: stray };
    const close = template.indexOf('}', open + 1);
    if (close < 0) return { ok: false, reason: 'unterminated {', at: open };
    const name = template.slice(open + 1, close);
    if (name.length === 0) return { ok: false, reason: 'empty placeholder', at: open };
    if (!isParamStart(name.charCodeAt(0))) {
      return { ok: false, reason: 'placeholder must start with a letter or _', at: open + 1 };
    }
    for (let offset = 1; offset < name.length; offset += 1) {
      if (!isParamPart(name.charCodeAt(offset))) {
        return { ok: false, reason: 'placeholder has an invalid character', at: open + 1 + offset };
      }
    }
    if (name.includes('{')) return { ok: false, reason: 'nested {', at: open };
    if (!seen.has(name)) {
      seen.add(name);
      names.push(name);
    }
    index = close + 1;
  }
  return { ok: true, names };
}

function pushHexByte(out: string[], byte: number): void {
  const hex = '0123456789ABCDEF';
  out.push('%', hex[(byte >> 4) & 0xf] ?? '0', hex[byte & 0xf] ?? '0');
}

function pushCodePoint(out: string[], codePoint: number): void {
  if (
    (codePoint >= 0x41 && codePoint <= 0x5a) ||
    (codePoint >= 0x61 && codePoint <= 0x7a) ||
    (codePoint >= 0x30 && codePoint <= 0x39) ||
    codePoint === 0x2d ||
    codePoint === 0x2e ||
    codePoint === 0x5f ||
    codePoint === 0x7e
  ) {
    out.push(String.fromCharCode(codePoint));
    return;
  }
  if (codePoint <= 0x7f) {
    pushHexByte(out, codePoint);
    return;
  }
  if (codePoint <= 0x7ff) {
    pushHexByte(out, 0xc0 | (codePoint >> 6));
    pushHexByte(out, 0x80 | (codePoint & 0x3f));
    return;
  }
  if (codePoint <= 0xffff) {
    pushHexByte(out, 0xe0 | (codePoint >> 12));
    pushHexByte(out, 0x80 | ((codePoint >> 6) & 0x3f));
    pushHexByte(out, 0x80 | (codePoint & 0x3f));
    return;
  }
  pushHexByte(out, 0xf0 | (codePoint >> 18));
  pushHexByte(out, 0x80 | ((codePoint >> 12) & 0x3f));
  pushHexByte(out, 0x80 | ((codePoint >> 6) & 0x3f));
  pushHexByte(out, 0x80 | (codePoint & 0x3f));
}

/**
 * RFC 3986 percent-encoding for one value. It never throws (a lone surrogate
 * becomes U+FFFD) and is safe in both path segments and query strings.
 */
export function percentEncode(value: string): string {
  const out: string[] = [];
  let index = 0;
  while (index < value.length) {
    const code = value.charCodeAt(index);
    let codePoint = code;
    if (code >= 0xd800 && code <= 0xdbff) {
      const low = index + 1 < value.length ? value.charCodeAt(index + 1) : 0;
      if (low >= 0xdc00 && low <= 0xdfff) {
        codePoint = ((code - 0xd800) << 10) + (low - 0xdc00) + 0x10000;
        index += 1;
      } else {
        codePoint = 0xfffd;
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      codePoint = 0xfffd;
    }
    pushCodePoint(out, codePoint);
    index += 1;
  }
  return out.join('');
}

export type TemplateSubstitution =
  | { readonly ok: true; readonly value: string }
  | { readonly ok: false; readonly missing: string };

function substitute(
  template: string,
  values: Readonly<Record<string, string>>,
  encode: boolean,
): TemplateSubstitution {
  const parsed = parseTemplate(template);
  if (!parsed.ok) return { ok: false, missing: '' };
  const parts: string[] = [];
  let index = 0;
  while (index < template.length) {
    const open = template.indexOf('{', index);
    if (open < 0) {
      parts.push(template.slice(index));
      break;
    }
    parts.push(template.slice(index, open));
    const close = template.indexOf('}', open + 1);
    const name = template.slice(open + 1, close);
    const value = values[name];
    if (value === undefined) return { ok: false, missing: name };
    parts.push(encode ? percentEncode(value) : value);
    index = close + 1;
  }
  return { ok: true, value: parts.join('') };
}

/** Replaces every placeholder from `values`; a missing value is a typed failure. */
export function substituteTemplate(
  template: string,
  values: Readonly<Record<string, string>>,
): TemplateSubstitution {
  return substitute(template, values, true);
}

/**
 * Raw substitution for map templates. Context values such as a response's
 * `baseUrl` already carry scheme and slashes; encoding them would break the
 * URL. The mapped value is still host-checked before it leaves the engine.
 */
export function substituteTemplateRaw(
  template: string,
  values: Readonly<Record<string, string>>,
): TemplateSubstitution {
  return substitute(template, values, false);
}
