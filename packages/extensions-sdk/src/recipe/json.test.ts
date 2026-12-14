import { describe, expect, it } from 'vitest';

import { parseBoundedJson, utf8ByteLength } from './json.js';

describe('bounded JSON parser', () => {
  it('parses valid JSON values and keeps the last duplicate key', () => {
    expect(parseBoundedJson('{"a":1,"b":2,"a":3}', 100)).toEqual({
      ok: true,
      value: { a: 3, b: 2 },
    });
    expect(parseBoundedJson(' [true, false, null, -1.5e+2, 0] ', 100)).toEqual({
      ok: true,
      value: [true, false, null, -150, 0],
    });
    expect(parseBoundedJson('"a\\nb\\t\\u0041\\/\\\\\\""', 100)).toEqual({
      ok: true,
      value: 'a\nb\tA/\\"',
    });
    expect(parseBoundedJson('{"x": {}}', 100)).toEqual({ ok: true, value: { x: {} } });
  });

  it('keeps a __proto__ key as an inert own property', () => {
    const parsed = parseBoundedJson('{"__proto__":{"polluted":true}}', 100);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const value = parsed.value as Record<string, unknown>;
    expect(Object.prototype.hasOwnProperty.call(value, '__proto__')).toBe(true);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it('rejects too-large bodies before parsing, measured in UTF-8 bytes', () => {
    expect(parseBoundedJson('"é"', 3)).toEqual({ ok: false, reason: 'too_large', offset: 0 });
    expect(parseBoundedJson('"abc"', 5)).toEqual({ ok: true, value: 'abc' });
    expect(utf8ByteLength('é')).toBe(2);
  });

  it.each([
    ['empty input', ''],
    ['whitespace only', '   '],
    ['truncated object', '{"a":'],
    ['truncated array', '[1,'],
    ['trailing comma in array', '[1,]'],
    ['trailing comma in object', '{"a":1,}'],
    ['object missing colon', '{"a" 1}'],
    ['object with non-string key', '{a:1}'],
    ['object missing value', '{"a":}'],
    ['object missing comma', '{"a":1 "b":2}'],
    ['array missing comma', '[1 2]'],
    ['missing closing brace', '{"a":1'],
    ['missing closing bracket', '[1'],
    ['unterminated string', '"abc'],
    ['invalid escape', '"\\x"'],
    ['dangling escape', '"abc\\'],
    ['short unicode escape', '"\\u12"'],
    ['non-hex unicode escape', '"\\uZZZZ"'],
    ['raw control character in string', '"a\u0001b"'],
    ['bad literal', 'tru'],
    ['leading zero number', '01'],
    ['bare minus', '-'],
    ['trailing dot', '1.'],
    ['empty exponent', '1e'],
    ['exponent without digits', '1e+'],
    ['leading dot number', '.5'],
    ['non-finite number', '1e999'],
    ['NaN', 'NaN'],
    ['Infinity', 'Infinity'],
    ['trailing garbage', '{"a":1}x'],
  ])('rejects invalid JSON: %s', (_label, text) => {
    const result = parseBoundedJson(text, 1_000);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('invalid');
  });

  it('rejects nesting deeper than the parser limit without throwing', () => {
    const depth = 70;
    const text = `${'['.repeat(depth)}0${']'.repeat(depth)}`;
    const result = parseBoundedJson(text, 10_000);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('invalid');
    expect(parseBoundedJson('[0]', 100).ok).toBe(true);
  });
});
