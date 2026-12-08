import { describe, expect, it } from 'vitest';

import {
  parseTemplate,
  percentEncode,
  substituteTemplate,
  substituteTemplateRaw,
} from './template';
import { applyTransform, decodeEntities, stripHtml } from './transforms';

describe('transforms', () => {
  it('trims text and primitives', () => {
    expect(applyTransform('trim', '  hello  ', {})).toBe('hello');
    expect(applyTransform('trim', 42, {})).toBe('42');
    expect(applyTransform('trim', { en: 'x' }, {})).toBeUndefined();
  });

  it('parses numbers only when finite', () => {
    expect(applyTransform('number', ' 12.5 ', {})).toBe(12.5);
    expect(applyTransform('number', 7, {})).toBe(7);
    expect(applyTransform('number', '', {})).toBeUndefined();
    expect(applyTransform('number', 'nope', {})).toBeUndefined();
    expect(applyTransform('number', Number.POSITIVE_INFINITY, {})).toBeUndefined();
  });

  it('normalizes dates to ISO and treats small numbers as seconds', () => {
    expect(applyTransform('date-iso', '2024-01-02T03:04:05+00:00', {})).toBe(
      '2024-01-02T03:04:05.000Z',
    );
    expect(applyTransform('date-iso', 1_700_000_000, {})).toBe('2023-11-14T22:13:20.000Z');
    expect(applyTransform('date-iso', 'not a date', {})).toBeUndefined();
  });

  it('resolves absolute and relative URLs', () => {
    expect(applyTransform('absolute-url', 'https://cdn.example.com/a.jpg', {})).toBe(
      'https://cdn.example.com/a.jpg',
    );
    expect(
      applyTransform('absolute-url', '/covers/a.jpg', { baseUrl: 'https://site.example.com/x' }),
    ).toBe('https://site.example.com/covers/a.jpg');
    expect(applyTransform('absolute-url', '/covers/a.jpg', {})).toBeUndefined();
    expect(
      applyTransform('absolute-url', 'https://user:pass@cdn.example.com/a.jpg', {}),
    ).toBeUndefined();
    expect(applyTransform('absolute-url', 'javascript:alert(1)', {})).toBeUndefined();
  });

  it('decodes named, decimal and hex entities', () => {
    expect(decodeEntities('One &amp; Only &lt;3&gt; &#39;quoted&#39; &#x41; &nbsp;')).toBe(
      "One & Only <3> 'quoted' A \u00a0",
    );
  });

  it('leaves unknown entities literal', () => {
    expect(decodeEntities('&unknown; &amp')).toBe('&unknown; &amp');
  });

  it('strips tags, comments and script/style bodies', () => {
    expect(stripHtml('<p>Hello <b>world</b> &amp; friends.</p>')).toBe('Hello world & friends.');
    expect(stripHtml('a<!-- hidden -->b<script>evil()</script>c<style>.x{}</style>d')).toBe('abcd');
    expect(stripHtml('no tags')).toBe('no tags');
  });

  it('decodes entities through the transform', () => {
    expect(applyTransform('decode-entities', '&amp;', {})).toBe('&');
    expect(applyTransform('decode-entities', 3, {})).toBeUndefined();
  });
});

describe('templates', () => {
  it('parses placeholder names uniquely', () => {
    const parsed = parseTemplate('https://x/{a}/{b}?a={a}');
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.names).toEqual(['a', 'b']);
  });

  it.each(['{', '}', 'a{b', '{}', '{1a}', '{a-b}'])('rejects bad template %j', (template) => {
    expect(parseTemplate(template).ok).toBe(false);
  });

  it('percent-encodes values for URLs', () => {
    expect(percentEncode('a b')).toBe('a%20b');
    expect(percentEncode('café')).toBe('caf%C3%A9');
    expect(percentEncode('\ud800')).toBe('%EF%BF%BD');
    expect(percentEncode("AZaz09-._~!'()*")).toBe('AZaz09-._~%21%27%28%29%2A');
  });

  it('substitutes encoded and raw values', () => {
    expect(substituteTemplate('https://x/{v}', { v: 'a b' })).toEqual({
      ok: true,
      value: 'https://x/a%20b',
    });
    expect(substituteTemplateRaw('https://x/{base}/a', { base: 'https://y/z' })).toEqual({
      ok: true,
      value: 'https://x/https://y/z/a',
    });
  });

  it('reports a missing value', () => {
    expect(substituteTemplate('https://x/{v}', {})).toEqual({ ok: false, missing: 'v' });
  });
});
