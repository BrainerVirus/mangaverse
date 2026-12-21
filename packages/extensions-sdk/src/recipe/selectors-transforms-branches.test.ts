import { describe, expect, it } from 'vitest';

import { parseHtml } from '../parse-html.js';
import { RECIPE_LIMITS } from './constants.js';
import { parseSelector, selectElements } from './selectors.js';
import { parseTemplate, percentEncode, substituteTemplate } from './template.js';
import { applyTransform, decodeEntities, stripHtml } from './transforms.js';

describe('selector parser and matcher branches', () => {
  it('parses wildcard, attribute operators, groups, and descendant/child combinators', () => {
    expect(parseSelector('*').ok).toBe(true);
    const parsed = parseSelector(
      'div.card#main[data-x][data-a="v"][data-b*=mid][data-c^=pre][data-d$=suf] > span, p',
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.groups).toHaveLength(2);
  });

  it.each([
    ['empty', ''],
    ['too long', `.${'a'.repeat(600)}`],
    ['empty group', ',a'],
    ['dangling comma', 'a,'],
    ['dangling child', 'a >'],
    ['unsupported sibling', 'a + b'],
    ['too many steps', Array.from({ length: 20 }, () => 'a').join(' ')],
    ['bad tag start', '1tag'],
    ['bad class', '.1class'],
    ['empty attribute name', '[=x]'],
    ['unclosed attribute', '[data-x'],
    ['unsupported operator', '[data-x|=y]'],
    ['unterminated attribute', '[data-x="y"'],
    ['missing attribute value', '[data-x=]'],
    ['unclosed attribute value quote', '[data-x="y]'],
  ])('rejects invalid selector: %s', (_label, selector) => {
    const result = parseSelector(selector);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected a selector error');
    expect(result.reason.length).toBeGreaterThan(0);
  });

  it('matches attribute operators, ids, classes, combinators, and non-matches', () => {
    const html = parseHtml(
      '<div id="root" class="wrap"><section class="outer"><div class="card" data-x="hello world" data-pre="prefix" data-suf="suffix"><span class="inner">Hi</span></div></section></div>',
    );
    if (!html.ok) throw new Error('expected html');
    const root = html.value;

    const select = (selector: string) => {
      const parsed = parseSelector(selector);
      if (!parsed.ok) throw new Error(parsed.reason);
      return selectElements(root, parsed.groups, false, 100).elements.length;
    };
    expect(select('[data-x]')).toBe(1);
    expect(select('[data-x="hello world"]')).toBe(1);
    expect(select('[data-x*="lo wo"]')).toBe(1);
    expect(select('[data-pre^="pre"]')).toBe(1);
    expect(select('[data-suf$="fix"]')).toBe(1);
    expect(select('[data-x="miss"]')).toBe(0);
    expect(select('#root')).toBe(1);
    expect(select('#other')).toBe(0);
    expect(select('.card')).toBe(1);
    expect(select('.card.missing')).toBe(0);
    expect(select('#root .inner')).toBe(1);
    expect(select('#root > .card')).toBe(0);
    expect(select('#root > .wrap')).toBe(0);
    expect(select('section > .card')).toBe(1);
    expect(select('section .card')).toBe(1);
    expect(select('.outer .inner')).toBe(1);
    expect(select('section > .inner')).toBe(0);
    expect(select('.card > .inner')).toBe(1);
    expect(select('span.inner')).toBe(1);
  });

  it('stops a selector walk at the node budget with a truncated result', () => {
    const html = parseHtml(
      Array.from({ length: RECIPE_LIMITS.selectorNodes + 50 }, () => '<i></i>').join(''),
    );
    if (!html.ok) throw new Error('expected html');
    const parsed = parseSelector('b');
    if (!parsed.ok) throw new Error(parsed.reason);
    const result = selectElements(html.value, parsed.groups, false, 100);
    expect(result.truncated).toBe(true);
    expect(result.elements).toHaveLength(0);
  });
});

describe('transform and template branch behavior', () => {
  it('handles invalid numeric entities, entity bounds, and unterminated HTML constructs', () => {
    expect(decodeEntities('&#; &#12a; &#0; &#x110000; &#55296;')).toBe(
      '&#; &#12a; &#0; &#x110000; &#55296;',
    );
    expect(decodeEntities('&#65; &#x1F600; &AMP;')).toBe('A 😀 &');
    expect(decodeEntities('a & b')).toBe('a & b');
    expect(stripHtml('a<!-- open')).toBe('a');
    expect(stripHtml('a</div')).toBe('a');
    expect(stripHtml('a<script>alert(1)</script')).toBe('a');
    expect(stripHtml('a<style>.x{}<')).toBe('a');
    expect(stripHtml('a<b')).toBe('a');
    expect(stripHtml('a</span>b')).toBe('ab');
  });

  it('returns undefined for non-finite, invalid, empty, and unsupported transform inputs', () => {
    expect(applyTransform('number', {}, {})).toBeUndefined();
    expect(applyTransform('date-iso', Number.NaN, {})).toBeUndefined();
    expect(applyTransform('date-iso', '', {})).toBeUndefined();
    expect(applyTransform('date-iso', '   ', {})).toBeUndefined();
    expect(applyTransform('date-iso', {}, {})).toBeUndefined();
    expect(applyTransform('date-iso', 1e20, {})).toBeUndefined();
    expect(applyTransform('absolute-url', '   ', {})).toBeUndefined();
    expect(applyTransform('absolute-url', 5, {})).toBeUndefined();
    expect(applyTransform('strip-html', 5, {})).toBeUndefined();
    expect(applyTransform('trim', true, {})).toBe('true');
    expect(applyTransform('unknown' as never, 'x', {})).toBeUndefined();
  });

  it('encodes surrogate pairs and lone surrogates, rejects nested/stray braces, and reports invalid templates on substitute', () => {
    expect(percentEncode('😀')).toBe('%F0%9F%98%80');
    expect(percentEncode('\udc00')).toBe('%EF%BF%BD');
    expect(parseTemplate('}a')).toEqual({ ok: false, reason: 'stray }', at: 0 });
    expect(parseTemplate('{a{b}}')).toEqual({
      ok: false,
      reason: 'placeholder has an invalid character',
      at: 2,
    });
    expect(substituteTemplate('{bad', {})).toEqual({ ok: false, missing: '' });
  });
});
