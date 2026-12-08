import { describe, expect, it } from 'vitest';

import { parseHtml } from '../parse-html';
import { evaluateJsonPath, parseJsonPath } from './path';
import { parseSelector, selectElements } from './selectors';
import { loadText } from './__tests__/support';

function root() {
  const parsed = parseHtml(loadText('../fixtures/html/catalog.html'));
  if (!parsed.ok) throw new Error('fixture HTML did not parse');
  return parsed.value;
}

describe('JSONPath-lite', () => {
  it('selects a root path and flattens an array', () => {
    const parsed = parseJsonPath('json.data[]', true);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const value = { data: [{ id: 'a' }, { id: 'b' }] };
    const result = evaluateJsonPath(value, parsed.steps);
    expect(result.values).toEqual([{ id: 'a' }, { id: 'b' }]);
  });

  it('supports bracket indexes and quoted keys', () => {
    const parsed = parseJsonPath('json.data[1]["display-name"]', true);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const value = { data: [{ 'display-name': 'first' }, { 'display-name': 'second' }] };
    expect(evaluateJsonPath(value, parsed.steps).values).toEqual(['second']);
  });

  it('flattens at an intermediate step', () => {
    const parsed = parseJsonPath('json.groups[].items[].name', true);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const value = {
      groups: [{ items: [{ name: 'a' }, { name: 'b' }] }, { items: [{ name: 'c' }] }],
    };
    expect(evaluateJsonPath(value, parsed.steps).values).toEqual(['a', 'b', 'c']);
  });

  it('returns no values for a missing key', () => {
    const parsed = parseJsonPath('json.data[].missing', true);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(evaluateJsonPath({ data: [{ id: 'a' }] }, parsed.steps).values).toEqual([]);
  });

  it('reports overflow rather than allocating past the cap', () => {
    const parsed = parseJsonPath('json.data[]', true);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const data = Array.from({ length: 20 }, (_, index) => index);
    const result = evaluateJsonPath({ data }, parsed.steps, 5);
    expect(result.overflow).toBe(true);
    expect(result.values).toHaveLength(5);
  });

  it.each([
    ['', true],
    ['data', true],
    ['json', false],
    ['json.', true],
    ['json..data', true],
    ['json.data[', true],
    ['json.data[x]', true],
    ['json.data[]extra', true],
  ])('validates root path %j', (expression, invalid) => {
    expect(parseJsonPath(expression, true).ok).toBe(!invalid);
  });

  it('rejects item paths with too many steps', () => {
    expect(parseJsonPath('a'.repeat(2), false).ok).toBe(true);
    expect(parseJsonPath(`a${'.b'.repeat(30)}`, false).ok).toBe(false);
  });
});

describe('CSS selector subset', () => {
  it.each([
    '.comic-card',
    'article.comic-card',
    'a.card-link[data-id]',
    '.comic-card > .card-title',
    '.catalog .card-title',
    '[data-id="fixture-one"]',
    '[href^="/manga/"]',
    'h2, .title',
  ])('accepts %s', (selector) => {
    expect(parseSelector(selector).ok).toBe(true);
  });

  it.each(['', 'div:', 'div + div', 'div ~ div', '.', '[name=]', 'a:has(img)', 'a:hover'])(
    'rejects %s',
    (selector) => {
      expect(parseSelector(selector).ok).toBe(false);
    },
  );

  it('selects cards, attributes, descendants and children', () => {
    const cards = parseSelector('.comic-card');
    expect(cards.ok).toBe(true);
    if (!cards.ok) return;
    expect(selectElements(root(), cards.groups, false).elements).toHaveLength(2);

    const links = parseSelector('a.card-link[data-id]');
    expect(links.ok).toBe(true);
    if (!links.ok) return;
    const selected = selectElements(root(), links.groups, false).elements;
    expect(selected.map((element) => element.getAttribute('data-id'))).toEqual([
      'fixture-one',
      'fixture-two',
    ]);

    const title = parseSelector('.comic-detail > .title');
    expect(title.ok).toBe(true);
    if (!title.ok) return;
    const detailTitle = selectElements(root(), title.groups, false).elements;
    expect(detailTitle).toHaveLength(1);
    expect(detailTitle[0]?.text.trim()).toBe('One & Only');
  });

  it('matches the item element when asked to include the root', () => {
    const cards = parseSelector('.comic-card');
    expect(cards.ok).toBe(true);
    if (!cards.ok) return;
    const card = selectElements(root(), cards.groups, false).elements[0];
    if (card === undefined) throw new Error('fixture card missing');
    expect(selectElements(card, cards.groups, false).elements).toHaveLength(0);
    expect(selectElements(card, cards.groups, true).elements).toHaveLength(1);
  });

  it('reports truncation at the result cap', () => {
    const cards = parseSelector('.comic-card');
    expect(cards.ok).toBe(true);
    if (!cards.ok) return;
    const result = selectElements(root(), cards.groups, false, 1);
    expect(result.elements).toHaveLength(2);
    expect(result.truncated).toBe(true);
  });
});
