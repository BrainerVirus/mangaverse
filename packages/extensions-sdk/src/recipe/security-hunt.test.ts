/**
 * Security hunt probes (#501): EXT-JSON/DOM/TPL/SEL/RCP rows in docs/security-audit.md.
 * They pin the recipe engine's hardened behaviour observed on 2026-12-09.
 */
import { describe, expect, it } from 'vitest';
import { normalizeRecipeDomain, isDeclaredRecipeHost } from './domain.js';
import comickRecipe from './examples/comick.recipe.json';
import { parseBoundedJson } from './json.js';
import { parseRecipeDocument } from './schema.js';
import { parseSelector } from './selectors.js';
import { parseTemplate, percentEncode } from './template.js';

describe('EXT-JSON bounded recipe JSON parser', () => {
  it('EXT-JSON-01 a __proto__ key stays an own property and pollutes nothing', () => {
    const result = parseBoundedJson('{"__proto__":{"polluted":true},"a":1}', 1024);
    expect(result.ok).toBe(true);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    const value = result.ok ? result.value : undefined;
    expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
    expect(Object.prototype.hasOwnProperty.call(value, '__proto__')).toBe(true);
  });

  it('EXT-JSON-02 constructor.prototype keys pollute nothing', () => {
    parseBoundedJson('{"constructor":{"prototype":{"polluted":true}}}', 1024);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });

  it('EXT-JSON-03 nesting past the depth bound is refused', () => {
    expect(parseBoundedJson(`${'['.repeat(100)}${']'.repeat(100)}`, 10_000).ok).toBe(false);
  });

  it('EXT-JSON-04 a body over the byte bound is refused before parsing', () => {
    expect(parseBoundedJson(JSON.stringify('x'.repeat(2000)), 1000).ok).toBe(false);
  });

  it('EXT-JSON-05 malformed input is a result, not a throw', () => {
    for (const text of ['{', '{"a":}', 'NaN', '[1,]', '\u0000', '"\\u12"']) {
      expect(parseBoundedJson(text, 1024).ok).toBe(false);
    }
  });

  it('EXT-JSON-06 a deep-ish 10k-element flat array parses within budget', () => {
    const started = performance.now();
    expect(
      parseBoundedJson(JSON.stringify(Array.from({ length: 10_000 }, (_, i) => i)), 1e6).ok,
    ).toBe(true);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe('EXT-DOM recipe domain declarations', () => {
  const cases: readonly (readonly [string, string, boolean])[] = [
    ['EXT-DOM-01 registrable domain', 'example.com', true],
    ['EXT-DOM-02 wildcard below registrable', '*.example.com', true],
    ['EXT-DOM-03 wildcard over a TLD', '*.com', false],
    ['EXT-DOM-04 wildcard over a public suffix', '*.co.uk', false],
    ['EXT-DOM-05 wildcard over a private suffix (github.io)', '*.github.io', false],
    ['EXT-DOM-06 wildcard over workers.dev', '*.workers.dev', false],
    ['EXT-DOM-07 IPv4 literal', '127.0.0.1', false],
    ['EXT-DOM-08 localhost', 'localhost', false],
    ['EXT-DOM-09 single label', 'intranet', false],
    ['EXT-DOM-10 trailing dot', 'example.com.', false],
    // Case is folded here; the document schema refuses a non-lowercase entry separately (EXT-RCP-09).
    ['EXT-DOM-11 uppercase is folded', 'Example.com', true],
    ['EXT-DOM-12 unicode (not punycode)', 'exämple.com', false],
    ['EXT-DOM-13 inner wildcard', 'a.*.example.com', false],
    ['EXT-DOM-14 surrounding space', ' example.com', false],
    ['EXT-DOM-15 port', 'example.com:8080', false],
    ['EXT-DOM-16 userinfo', 'user@example.com', false],
    // SEC-EXT-3 (info): special-use names pass; the desktop transport still refuses their
    // private addresses after DNS, and the web gateway has its own committed allowlist.
    ['EXT-DOM-17 .local mDNS (accepted, info)', 'printer.local', true],
    ['EXT-DOM-18 .internal (accepted, info)', 'metadata.google.internal', true],
  ];
  for (const [label, domain, expected] of cases) {
    it(`${label}`, () => {
      expect(normalizeRecipeDomain(domain).ok).toBe(expected);
    });
  }

  it('EXT-DOM-19 a wildcard covers subdomains only, never the apex or a look-alike', () => {
    expect(isDeclaredRecipeHost(['*.example.com'], 'cdn.example.com')).toBe(true);
    expect(isDeclaredRecipeHost(['*.example.com'], 'example.com')).toBe(false);
    expect(isDeclaredRecipeHost(['*.example.com'], 'evilexample.com')).toBe(false);
    expect(isDeclaredRecipeHost(['example.com'], 'example.com.evil.net')).toBe(false);
  });
});

describe('EXT-TPL template substitution', () => {
  it('EXT-TPL-01 a value cannot inject a path, query, fragment or authority', () => {
    const encoded = percentEncode('../@evil.com/?x=1#y');
    expect(encoded).not.toMatch(/[/?#@]/);
  });

  it('EXT-TPL-02 CR/LF and NUL are percent-encoded', () => {
    expect(percentEncode('a\r\nb\0')).toBe('a%0D%0Ab%00');
  });

  it('EXT-TPL-03 malformed placeholders are refused', () => {
    for (const template of ['{', '}', '{}', '{1a}', '{a-b}', '{{a}}']) {
      expect(parseTemplate(template).ok).toBe(false);
    }
  });
});

describe('EXT-SEL selector parser bounds', () => {
  it('EXT-SEL-01 an over-long selector is refused', () => {
    expect(parseSelector('div '.repeat(500)).ok).toBe(false);
  });

  it('EXT-SEL-02 script-like or unsupported syntax is refused', () => {
    for (const selector of [
      'div:has(script)',
      'a[href^="javascript:"]:not(x)',
      '<img onerror=1>',
    ]) {
      expect(parseSelector(selector).ok).toBe(false);
    }
  });
});

describe('EXT-RCP recipe document schema', () => {
  // A real approved recipe, so every negative case differs from a valid document by one change.
  const base = comickRecipe as unknown as Record<string, unknown>;

  it('EXT-RCP-00 control: the unmodified recipe parses', () => {
    expect(parseRecipeDocument(JSON.stringify(base)).ok).toBe(true);
  });
  const bad: readonly (readonly [string, Record<string, unknown> | string])[] = [
    ['EXT-RCP-01 unknown top-level key', { ...base, eval: 'x' }],
    ['EXT-RCP-02 http source', { ...base, source: 'http://example.com' }],
    ['EXT-RCP-03 IP domain', { ...base, domains: ['10.0.0.1'] }],
    ['EXT-RCP-04 empty domains', { ...base, domains: [] }],
    [
      'EXT-RCP-05 too many domains',
      { ...base, domains: Array.from({ length: 33 }, (_, i) => `d${i}.example.com`) },
    ],
    ['EXT-RCP-06 non-slug id', { ...base, id: '../evil' }],
    ['EXT-RCP-07 bad version', { ...base, version: '1.0' }],
    [
      'EXT-RCP-08 __proto__ key',
      JSON.parse(`{"__proto__":{"x":1},${JSON.stringify(base).slice(1)}`),
    ],
  ];
  for (const [label, document] of bad) {
    it(`${label}`, () => {
      const text = typeof document === 'string' ? document : JSON.stringify(document);
      expect(parseRecipeDocument(text).ok).toBe(false);
      expect(({} as Record<string, unknown>)['x']).toBeUndefined();
    });
  }
});
