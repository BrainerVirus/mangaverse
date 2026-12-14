import { describe, expect, it } from 'vitest';

import { canonicalDocumentText, recipeDocumentDigest } from './canonical.js';
import { runRecipeOperation } from './engine.js';
import { loadJson, loadText } from './__tests__/support.js';

function comickHandler(url: string) {
  const path = new URL(url).pathname;
  if (path === '/v1.0/search') return { body: loadText('../fixtures/comick/search.json') };
  if (path.endsWith('/chapters')) return { body: loadText('../fixtures/comick/chapters.json') };
  if (path.startsWith('/comic/') && path.includes('/chapter/')) {
    return { body: loadText('../fixtures/comick/pages.json') };
  }
  if (path.startsWith('/comic/')) return { body: loadText('../fixtures/comick/detail.json') };
  return undefined;
}

function recordedRequest(handler: (url: string) => { body: string } | undefined) {
  return async (input: { readonly url: string }) => {
    const recorded = handler(input.url);
    if (recorded === undefined) throw new Error(`No fixture for ${input.url}`);
    return { ok: true as const, value: { status: 200, headers: {}, bodyText: recorded.body } };
  };
}

function v2Clone(): Record<string, unknown> {
  const recipe = structuredClone(loadJson('../examples/comick.recipe.json')) as Record<
    string,
    unknown
  >;
  recipe['schemaVersion'] = 2;
  const operations = recipe['operations'] as Record<string, Record<string, unknown>>;
  // This parity pass is a single page; the paged feed has its own suite.
  delete operations['chapters']?.['pagination'];
  return recipe;
}

describe('v1 to v2 parity', () => {
  const v1 = loadJson('../examples/comick.recipe.json');
  const v2 = v2Clone();

  it.each(['search', 'detail', 'chapters', 'pages'] as const)(
    'Given the same %s mapping, When run through v1 and v2, Then the normalized result is equal',
    async (operation) => {
      const params =
        operation === 'search'
          ? { query: '', page: 1, limit: 20 }
          : operation === 'detail'
            ? { mangaId: 'comick-solo-leveling' }
            : operation === 'chapters'
              ? { mangaId: 'comick-solo-leveling' }
              : { mangaId: 'comick-solo-leveling', chapterId: 'comick-chapter-1' };
      const v1Result = await runRecipeOperation(v1, operation, params, {
        request: recordedRequest(comickHandler),
      });
      const v2Result = await runRecipeOperation(v2, operation, params, {
        request: recordedRequest(comickHandler),
      });
      expect(v1Result.ok).toBe(true);
      expect(v2Result.ok).toBe(true);
      if (!v1Result.ok || !v2Result.ok) return;
      expect(v2Result.value).toEqual(v1Result.value);
    },
  );

  it('Given a v2 document, When hashed, Then key order never changes the digest', async () => {
    const first = await recipeDocumentDigest(v2);
    const reordered = Object.fromEntries(Object.entries(v2).reverse());
    expect(canonicalDocumentText(reordered)).toBe(canonicalDocumentText(v2));
    expect(await recipeDocumentDigest(reordered)).toBe(first);
  });
});
