import { describe, expect, it } from 'vitest';

import { recipeDocumentDigest } from './canonical.js';
import type { RecipeOperationName } from './constants.js';
import { runRecipeOperation } from './engine.js';
import { validateRecipeRequestIntent } from './plan.js';
import { validateRecipeDocument } from './schema.js';
import { createStubRequest, loadJson, loadText } from './__tests__/support.js';

const LEGACY_V1_DIGEST = '07b7a9fd8053166d4274a0e9e5416c7649105e6121baf09ad85a3e8edb6267be';
const MIGRATED_V2_DIGEST = 'ff77a419f2788e2c021eeb07d2a9c57a51ff9545a734b36def31d11e7a22020e';
const MANGADEX_ID = 'dc332d04-d3b0-413c-a767-70f5e451b031';
const MANGADEX_CHAPTER_ID = 'c7649b69-6d7a-466c-a428-ab9b086ebe35';

function mangadexHandler(url: string) {
  const path = new URL(url).pathname;
  if (path.startsWith('/at-home/server/')) {
    return { body: loadText('../fixtures/mangadex/at-home.json') };
  }
  if (path.endsWith('/feed')) return { body: loadText('../fixtures/mangadex/feed.json') };
  if (path.startsWith('/manga/')) return { body: loadText('../fixtures/mangadex/detail.json') };
  if (path === '/manga') return { body: loadText('../fixtures/mangadex/search.json') };
  return undefined;
}

function paramsFor(operation: RecipeOperationName) {
  if (operation === 'search') return { query: '', limit: 20, page: 1 };
  if (operation === 'detail') return { mangaId: MANGADEX_ID };
  if (operation === 'chapters') return { mangaId: MANGADEX_ID };
  if (operation === 'browseLatest' || operation === 'browsePopular') {
    return { page: 1, limit: 20 };
  }
  return { chapterId: MANGADEX_CHAPTER_ID };
}

describe('MangaDex recipe v1 to v2 migration', () => {
  const legacy = loadJson('../fixtures/mangadex/v1.recipe.json');
  const migrated = loadJson('../examples/mangadex.recipe.json');

  it('re-pins only the intentionally migrated document and preserves the v1 pin', async () => {
    expect(await recipeDocumentDigest(legacy)).toBe(LEGACY_V1_DIGEST);
    expect(await recipeDocumentDigest(migrated)).toBe(MIGRATED_V2_DIGEST);
    const legacyValidated = validateRecipeDocument(legacy);
    const migratedValidated = validateRecipeDocument(migrated);
    expect(legacyValidated.ok).toBe(true);
    expect(migratedValidated.ok).toBe(true);
    if (!legacyValidated.ok || !migratedValidated.ok) return;
    expect(legacyValidated.value.schemaVersion).toBe(1);
    expect(migratedValidated.value.schemaVersion).toBe(2);
  });

  it('gives byte-identical operation results between the frozen v1 document and the migrated v2 document', async () => {
    for (const operation of ['search', 'detail', 'chapters', 'pages'] as const) {
      const legacyStub = createStubRequest(mangadexHandler);
      const migratedStub = createStubRequest(mangadexHandler);
      const v1Result = await runRecipeOperation(legacy, operation, paramsFor(operation), {
        request: legacyStub.request,
      });
      const v2Result = await runRecipeOperation(migrated, operation, paramsFor(operation), {
        request: migratedStub.request,
        ...(operation === 'search' || operation === 'chapters'
          ? { contentSelection: { kind: 'only' as const, tags: ['en'] } }
          : {}),
      });
      if (!v1Result.ok) throw new Error(`v1 ${operation} failed: ${v1Result.error.message}`);
      if (!v2Result.ok) throw new Error(`v2 ${operation} failed: ${v2Result.error.message}`);
      expect(v2Result.value).toEqual(v1Result.value);
      expect(migratedStub.calls.length).toBeGreaterThan(0);
    }
  });

  it('declares capabilities matching the operations and emits requests inside each reviewed grant', async () => {
    const validated = validateRecipeDocument(migrated);
    if (!validated.ok) throw new Error(validated.error.message);
    const recipe = validated.value;
    if (recipe.schemaVersion !== 2) throw new Error('expected a migrated v2 recipe');
    expect(
      [...recipe.capabilities].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0)),
    ).toEqual(
      Object.keys(recipe.operations).sort((left, right) =>
        left < right ? -1 : left > right ? 1 : 0,
      ),
    );

    for (const operation of recipe.capabilities) {
      const stub = createStubRequest(mangadexHandler);
      const result = await runRecipeOperation(recipe, operation, paramsFor(operation), {
        request: stub.request,
        ...(operation === 'search' || operation === 'chapters'
          ? { contentSelection: { kind: 'only' as const, tags: ['en'] } }
          : {}),
      });
      if (!result.ok) throw new Error(`${operation} failed: ${result.error.message}`);
      for (const request of stub.calls) {
        expect(request.operation).toBe(operation);
        expect(request.method).toBe('GET');
        const granted = validateRecipeRequestIntent(recipe, operation, {
          url: request.url,
          method: request.method ?? 'GET',
          ...(request.headers !== undefined ? { headers: request.headers } : {}),
          timeoutMs: request.timeoutMs ?? 15_000,
        });
        if (!granted.ok) throw new Error(`${operation}: ${granted.error.message} ${request.url}`);
      }
      const first = new URL(stub.calls[0]?.url ?? '');
      expect({
        searchLanguage:
          operation === 'search'
            ? first.searchParams.getAll('availableTranslatedLanguage[]')
            : null,
        translatedLanguage: first.searchParams.has('translatedLanguage[]'),
        chapterOrder: first.searchParams.get('order[chapter]'),
      }).toEqual({
        searchLanguage: operation === 'search' ? ['en'] : null,
        // chapters declares full-feed + local filter: the language parameter is omitted.
        translatedLanguage: false,
        chapterOrder: operation === 'chapters' ? 'asc' : null,
      });
    }
  });

  it('filters the migrated full-feed chapters locally for an explicit selection and keeps all for all', async () => {
    for (const selection of [{ kind: 'only' as const, tags: ['en'] }, { kind: 'all' as const }]) {
      const stub = createStubRequest(mangadexHandler);
      const result = await runRecipeOperation(
        migrated,
        'chapters',
        { mangaId: MANGADEX_ID },
        { request: stub.request, contentSelection: selection },
      );
      if (!result.ok) throw new Error(result.error.message);
      expect(result.value.map((chapter) => chapter.language)).toEqual(['en', 'en']);
      expect(new URL(stub.calls[0]?.url ?? '').searchParams.has('translatedLanguage[]')).toBe(
        false,
      );
    }
  });

  it('keeps comick, html-fixture and mangaupdates on v1 where v1 parity is the proof', () => {
    for (const name of ['comick', 'html-fixture', 'mangaupdates']) {
      const document = loadJson(`../examples/${name}.recipe.json`) as { schemaVersion?: unknown };
      expect(document.schemaVersion).toBe(1);
    }
  });
});
