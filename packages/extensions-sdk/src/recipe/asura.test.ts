import { describe, expect, it } from 'vitest';

import { loadJson, loadText } from './__tests__/support.js';
import { runRecipeOperation } from './engine.js';

/**
 * Recorded from api.asurascans.com on 2026-12-25, then cut down to fewer rows and fields (#894).
 * The details answer has come both at the top level and under `data`.
 */
const recipe = loadJson('../fixtures/asura/asurascans.recipe.json');

function fixtureFor(url: string): string {
  const path = new URL(url).pathname;
  if (path === '/api/search') return 'search';
  if (path.endsWith('/chapters')) return 'chapters';
  if (/\/chapters\/[^/]+$/.test(path)) return 'pages';
  if (path.startsWith('/api/series/')) return 'detail';
  throw new Error(`No recorded response for ${url}`);
}

function answering(detail: string) {
  return async (input: { readonly url: string }) => {
    const name = fixtureFor(input.url);
    const bodyText = loadText(`../fixtures/asura/${name === 'detail' ? detail : name}.json`);
    return { ok: true as const, value: { status: 200, headers: {}, bodyText } };
  };
}

const request = answering('detail');

const mangaId = 'fated-to-be-loved-by-villains';

describe('Asura Scans against its current API', () => {
  it.each(['detail', 'detail-enveloped'])('reads a title from the %s answer', async (shape) => {
    const result = await runRecipeOperation(
      recipe,
      'detail',
      { mangaId },
      { request: answering(shape) },
    );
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

  it('infers English for chapters when the single-language recipe omits a per-chapter language field (#912)', async () => {
    const result = await runRecipeOperation(recipe, 'chapters', { mangaId }, { request });
    if (!result.ok) throw new Error(result.error.message);
    expect(result.value.length).toBeGreaterThan(0);
    expect(result.value.every((chapter) => chapter.language === 'en')).toBe(true);
  });
});
