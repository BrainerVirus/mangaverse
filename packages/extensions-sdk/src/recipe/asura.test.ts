import { describe, expect, it } from 'vitest';

import { loadJson, loadText } from './__tests__/support.js';
import { runRecipeOperation } from './engine.js';

/** Responses recorded from api.asurascans.com on 2026-12-25 and trimmed (#894). */
const recipe = loadJson('../fixtures/asura/asurascans.recipe.json');

function fixtureFor(url: string): string {
  const path = new URL(url).pathname;
  if (path === '/api/search') return 'search';
  if (path.endsWith('/chapters')) return 'chapters';
  if (/\/chapters\/[^/]+$/.test(path)) return 'pages';
  if (path.startsWith('/api/series/')) return 'detail';
  throw new Error(`No recorded response for ${url}`);
}

async function request(input: { readonly url: string }) {
  const bodyText = loadText(`../fixtures/asura/${fixtureFor(input.url)}.json`);
  return { ok: true as const, value: { status: 200, headers: {}, bodyText } };
}

const mangaId = 'fated-to-be-loved-by-villains';

describe('Asura Scans against its current API', () => {
  it('reads a title from data.series, with its cover', async () => {
    const result = await runRecipeOperation(recipe, 'detail', { mangaId }, { request });
    if (!result.ok) throw new Error(result.error.message);
    expect(result.value.coverUrl).toMatch(/^https:\/\/cdn\.asurascans\.com\/.+\.webp$/);
  });

  it('reads chapter pages from the JSON API, not the challenged web page', async () => {
    const result = await runRecipeOperation(
      recipe,
      'pages',
      { mangaId, chapterId: '0' },
      { request },
    );
    if (!result.ok) throw new Error(result.error.message);
    expect(result.value.map((page) => page.imageUrl)).toEqual([
      expect.stringContaining('/0/001.webp?v='),
      expect.stringContaining('/0/002.webp?v='),
    ]);
  });
});
