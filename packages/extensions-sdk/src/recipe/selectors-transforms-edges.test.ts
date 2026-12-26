import { describe, expect, it } from 'vitest';

import { parseHtml } from '../parse-html.js';
import { parseSelector, selectElements } from './selectors.js';
import { applyRecipeTransform, decodeEntities, stripHtml } from './transforms.js';

function selectorGroups(selector: string, extended = true) {
  const parsed = parseSelector(selector, { extended });
  if (!parsed.ok) throw new Error(`${selector}: ${parsed.reason}`);
  return parsed.groups;
}

function select(
  root: ReturnType<typeof parseHtml> extends infer _ ? any : never,
  selector: string,
) {
  let foundRoot = root;
  if (!foundRoot.ok) throw new Error('expected html');
  return selectElements(foundRoot.value, selectorGroups(selector), false, 100, { extended: true });
}

describe('selector parser boundary branches', () => {
  it.each([
    'a, ',
    '[a=',
    'li:nth-child(1234567890)',
    'li:nth-child(123456n)',
    'li:nth-child(2xn)',
    'li:nth-child(0n)',
    'li:nth-child(n+1234567)',
    'li:nth-child(n+2x)',
    'li:nth-child(2',
    'div:contains(',
    'div:contains("x"',
    'div:contains("x", y)',
    'div:contains("")',
    'div:contains("a\\',
    'div:(x)',
    'div:not',
    'div:not.x',
    'div:unknown(x)',
    'div:not( )',
    'div:not([a]):not([b]):not([c]):not([d]):not([e])',
  ])('rejects extended selector edge %s', (selector) => {
    const result = parseSelector(selector, { extended: true });
    expect(result.ok).toBe(false);
  });

  it('accepts signed and unquoted nth-child formulas and escaped contains text', () => {
    expect(parseSelector('li:nth-child(+2n-1)', { extended: true }).ok).toBe(true);
    expect(parseSelector('li:nth-child(-2n+3)', { extended: true }).ok).toBe(true);
    expect(parseSelector('li:nth-child(odd)', { extended: true }).ok).toBe(true);
    expect(parseSelector('li:nth-child( even )', { extended: true }).ok).toBe(true);
    expect(parseSelector('div:contains("a\\)b")', { extended: true }).ok).toBe(true);
    expect(parseSelector('div:contains("a\\"b")', { extended: true }).ok).toBe(true);
    expect(parseSelector('div:not(*)', { extended: true }).ok).toBe(true);
    expect(parseSelector('div:not(#x)', { extended: true }).ok).toBe(true);
    expect(parseSelector('div:not(.c)', { extended: true }).ok).toBe(true);
  });

  it('rejects pseudo-classes on the frozen v1 parser', () => {
    expect(parseSelector('a:not(b)').ok).toBe(false);
  });
});

describe('selector matcher edge branches', () => {
  const html = parseHtml(
    [
      '<div class="root">',
      '  <section class="outer">',
      '    <span data-id="1" class="item">One</span>',
      '    <span data-id="2" class="item">Two</span>',
      '    <em data-id="3">Three</em>',
      '  </section>',
      '</div>',
    ].join(''),
  );
  if (!html.ok) throw new Error('expected html');
  const root = html.value;

  it('matches extended pseudos and sibling combinators against non-matches', () => {
    expect(select(html, 'span + span').elements).toHaveLength(1);
    expect(select(html, 'span + em').elements).toHaveLength(1);
    expect(select(html, 'span ~ em').elements).toHaveLength(1);
    expect(select(html, 'span ~ missing').elements).toHaveLength(0);
    expect(select(html, 'em + span').elements).toHaveLength(0);
    expect(select(html, 'section span').elements).toHaveLength(2);
    expect(select(html, '.missing span').elements).toHaveLength(0);
    expect(select(html, 'span:nth-child(1)').elements).toHaveLength(1);
    expect(select(html, 'span:nth-child(2)').elements).toHaveLength(1);
    expect(select(html, 'span:nth-child(9)').elements).toHaveLength(0);
    expect(select(html, 'section > span').elements).toHaveLength(2);
    expect(select(html, 'div > span').elements).toHaveLength(0);
    expect(select(html, 'span:contains(One)').elements).toHaveLength(1);
    expect(select(html, 'span:contains(missing)').elements).toHaveLength(0);
    expect(select(html, 'span:not(.item)').elements).toHaveLength(0);
    expect(select(html, 'span:not(.missing)').elements).toHaveLength(2);
    expect(select(html, 'section:has(em)').elements).toHaveLength(1);
    expect(select(html, 'section:has(missing)').elements).toHaveLength(0);
    expect(select(html, 'div:has(span)').elements).toHaveLength(1);
    expect(select(html, '.item:contains(Two)').elements).toHaveLength(1);
  });

  it('matches roots with no parent element and walks text nodes for :contains', () => {
    const div = root.querySelector('div.root');
    if (div === null) throw new Error('expected element');
    const rootResult = selectElements(div, selectorGroups('.root'), true, 100, {
      extended: true,
    });
    expect(rootResult.elements).toHaveLength(1);
    expect(
      selectElements(div, selectorGroups('.root > .missing'), true, 100).elements,
    ).toHaveLength(0);
    expect(
      selectElements(div, selectorGroups('.root + .missing'), true, 100).elements,
    ).toHaveLength(0);
    const empty = parseHtml('<div class="a"></div>');
    if (!empty.ok) throw new Error('expected html');
    const emptyDiv = empty.value.querySelector('div');
    if (emptyDiv === null) throw new Error('expected element');
    const parsed = parseSelector('div:contains(x)', { extended: true });
    if (!parsed.ok) throw new Error(parsed.reason);
    const result = selectElements(emptyDiv, parsed.groups, true, 100);
    expect(result.elements).toHaveLength(0);
    expect(select(html, 'span:contains(One)').elements[0]?.textContent).toContain('One');
  });
});

function b64(bytes: readonly number[]): string {
  return Buffer.from(bytes).toString('base64');
}

describe('transform branch edges', () => {
  it('decodes lowercase hex, rejects hex non-digits and handles non-string entities/HTML', () => {
    expect(decodeEntities('&#x1f600;')).toBe('😀');
    expect(decodeEntities('&#x12g;')).toBe('&#x12g;');
    expect(applyRecipeTransform('decode-entities', 5, {})).toEqual({ ok: true, value: undefined });
    expect(applyRecipeTransform('strip-html', null, {})).toEqual({ ok: true, value: undefined });
    expect(stripHtml('<style>x</style>')).toBe('');
  });

  it('applies string transform bounds and descriptor edge cases', () => {
    expect(applyRecipeTransform('base64', 5, {})).toEqual({ ok: true, value: undefined });
    expect(applyRecipeTransform('base64-decode', {}, {})).toEqual({ ok: true, value: undefined });
    expect(applyRecipeTransform('unknown' as never, 'x', {})).toEqual({
      ok: true,
      value: undefined,
    });
    expect(applyRecipeTransform({ name: 'other' } as never, 'x', {})).toEqual({
      ok: true,
      value: undefined,
    });
    expect(applyRecipeTransform({ name: 'split', separator: '' } as never, 'a', {})).toEqual({
      ok: true,
      value: undefined,
    });
    expect(
      applyRecipeTransform({ name: 'split', separator: '/', index: 1 } as never, 'a/b', {}),
    ).toEqual({ ok: true, value: 'b' });
    expect(applyRecipeTransform('path-segment', '   ', {})).toEqual({
      ok: true,
      value: undefined,
    });
    expect(applyRecipeTransform('path-segment', 'https://[bad', {})).toEqual({
      ok: true,
      value: undefined,
    });
    expect(applyRecipeTransform('path-segment', '/a/b?x=1#y', {})).toEqual({
      ok: true,
      value: 'a',
    });
    expect(applyRecipeTransform('path-segment', '/a/b#y', {})).toEqual({
      ok: true,
      value: 'a',
    });
    expect(applyRecipeTransform('path-segment', '/', {})).toEqual({
      ok: true,
      value: undefined,
    });
    expect(applyRecipeTransform('path-segment', '/a//b', {})).toEqual({
      ok: true,
      value: 'a',
    });
    expect(applyRecipeTransform({ name: 'path-segment', index: 2 } as never, '/a/b', {})).toEqual({
      ok: true,
      value: undefined,
    });
  });

  it('decodes base64 URL-safe digits, padding errors and invalid quantum bits', () => {
    expect(applyRecipeTransform('base64-decode', b64([0x3e]), {})).toEqual({
      ok: true,
      value: '>',
    });
    expect(applyRecipeTransform('base64-decode', '++++', {})).toEqual({
      ok: true,
      value: undefined,
    });
    expect(applyRecipeTransform('base64-decode', '____', {})).toEqual({
      ok: true,
      value: undefined,
    });
    expect(applyRecipeTransform('base64-decode', 'A===', {})).toEqual({
      ok: true,
      value: undefined,
    });
    expect(applyRecipeTransform('base64-decode', '==', {})).toEqual({
      ok: true,
      value: undefined,
    });
    expect(applyRecipeTransform('base64-decode', 'AA=', {})).toEqual({
      ok: true,
      value: undefined,
    });
    expect(applyRecipeTransform('base64-decode', 'A', {})).toEqual({
      ok: true,
      value: undefined,
    });
    expect(applyRecipeTransform('base64-decode', '***', {})).toEqual({
      ok: true,
      value: undefined,
    });
    expect(applyRecipeTransform('base64-decode', 'AB', {})).toEqual({
      ok: true,
      value: undefined,
    });
    expect(applyRecipeTransform('base64-decode', 'AA', {})).toEqual({
      ok: true,
      value: '\u0000',
    });
    expect(applyRecipeTransform('base64-decode', 'AAB', {})).toEqual({
      ok: true,
      value: undefined,
    });
    expect(applyRecipeTransform('base64-decode', 'AAAA', {})).toEqual({
      ok: true,
      value: '\u0000\u0000\u0000',
    });
  });

  it('validates strict UTF-8 sequences from base64-decoded bytes', () => {
    const invalid = [
      [0x80],
      [0xc2],
      [0xc2, 0x41],
      [0xc2, 0xc0],
      [0xe2, 0x82],
      [0xe2, 0x41, 0xac],
      [0xe2, 0xc0, 0xac],
      [0xe2, 0x82, 0x41],
      [0xe2, 0x82, 0xc0],
      [0xe0, 0x80, 0xa0],
      [0xed, 0xa0, 0x80],
      [0xf0],
      [0xf0, 0x9f],
      [0xf0, 0x9f, 0x98],
      [0xf0, 0x01, 0x98, 0x80],
      [0xf0, 0xc0, 0x98, 0x80],
      [0xf0, 0x9f, 0x01, 0x80],
      [0xf0, 0x9f, 0xc0, 0x80],
      [0xf0, 0x9f, 0x98, 0x01],
      [0xf0, 0x9f, 0x98, 0xc0],
      [0xf0, 0x80, 0x80, 0x80],
      [0xf4, 0x90, 0x80, 0x80],
    ];
    for (const bytes of invalid) {
      expect(applyRecipeTransform('base64-decode', b64(bytes), {})).toEqual({
        ok: true,
        value: undefined,
      });
    }
    for (const [bytes, text] of [
      [[0xc3, 0xa9], 'é'],
      [[0xe2, 0x82, 0xac], '€'],
      [[0xf0, 0x9f, 0x98, 0x80], '😀'],
    ] as const) {
      expect(applyRecipeTransform('base64-decode', b64(bytes), {})).toEqual({
        ok: true,
        value: text,
      });
    }
  });

  it('stops descendant walks cleanly at the synthetic document root', () => {
    const html = parseHtml(
      '<!doctype html><html><body><section><picture><img src="a.jpg"></picture></section><img src="b.jpg"></body></html>',
    );
    const result = select(html, 'section picture img');
    expect(result.elements).toHaveLength(1);
    expect(result.elements[0]?.getAttribute('src')).toBe('a.jpg');
  });

  it('preserves sibling combinators and :nth-child on top-level HTML fragments', () => {
    const fragment = parseHtml('<div>a</div><div>b</div>');
    expect(select(fragment, 'div + div').elements.map((el) => el.text)).toEqual(['b']);
    expect(select(fragment, 'div ~ div').elements.map((el) => el.text)).toEqual(['b']);
    expect(select(fragment, 'div:nth-child(1)').elements.map((el) => el.text)).toEqual(['a']);
    expect(select(fragment, 'div:nth-child(2)').elements.map((el) => el.text)).toEqual(['b']);
  });
});
