import { describe, expect, it } from 'vitest';

import { runRecipeOperation } from './engine.js';
import { RECIPE_ERROR_CODES } from './errors.js';
import { createStubRequest, singleResponse } from './__tests__/support.js';

type JsonObject = Record<string, unknown>;

function searchRecipe(language: JsonObject | undefined, aliases?: JsonObject): JsonObject {
  return {
    schemaVersion: 2,
    id: 'language-fixture',
    name: 'Language fixture',
    version: '2.0.0',
    source: 'https://example.com',
    domains: ['api.example.com'],
    languages: ['en', 'es'],
    ...(aliases !== undefined ? { languageAliases: aliases } : {}),
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    capabilities: ['search'],
    operations: {
      search: {
        response: 'json',
        request: {
          method: 'GET',
          url: 'https://api.example.com/search?q={query}',
          params: { query: { type: 'string', required: false, default: '' } },
        },
        ...(language !== undefined ? { language } : {}),
        items: 'json.data[]',
        map: { mangaId: 'id', title: 'title' },
      },
    },
  };
}

function chaptersRecipe(): JsonObject {
  return {
    schemaVersion: 2,
    id: 'full-feed-fixture',
    name: 'Full feed fixture',
    version: '2.0.0',
    source: 'https://example.com',
    domains: ['api.example.com'],
    languages: ['en', 'es'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    capabilities: ['chapters'],
    operations: {
      chapters: {
        response: 'json',
        request: {
          method: 'GET',
          url: 'https://api.example.com/feed?limit={limit}',
          params: { limit: { type: 'integer', min: 1, default: 100 } },
        },
        language: { mode: 'full-feed', localFilter: 'chapter-language' },
        items: 'json.data[]',
        map: {
          chapterId: 'id',
          releaseId: 'id',
          language: 'language',
          title: 'title',
          index: 'index',
        },
      },
    },
  };
}

const SEARCH_BODY = JSON.stringify({ data: [{ id: 'm1', title: 'One' }] });
const CHAPTER_BODY = JSON.stringify({
  data: [
    { id: 'ch-en', language: 'en', title: 'English', index: 1 },
    { id: 'ch-es', language: 'es', title: 'Spanish', index: 1 },
  ],
});

async function runSearch(
  recipe: JsonObject,
  selection: { readonly kind: 'all' } | { readonly kind: 'only'; readonly tags: readonly string[] },
) {
  const stub = createStubRequest(singleResponse(SEARCH_BODY));
  const result = await runRecipeOperation(
    recipe,
    'search',
    {},
    {
      request: stub.request,
      contentSelection: selection,
    },
  );
  return { result, stub };
}

function languageValues(url: string | undefined, name = 'language'): readonly string[] {
  if (url === undefined) return [];
  return new URL(url).searchParams.getAll(name);
}

describe('v2 language modes', () => {
  it('none sends no language parameter for either selection kind', async () => {
    for (const selection of [{ kind: 'all' } as const, { kind: 'only', tags: ['en'] } as const]) {
      const { result, stub } = await runSearch(searchRecipe(undefined), selection);
      expect(result.ok).toBe(true);
      expect(languageValues(stub.calls[0]?.url)).toEqual([]);
    }
  });

  it('one sends exactly one wire code and refuses all or a longer list before I/O', async () => {
    const recipe = searchRecipe({ mode: 'one', queryParam: 'language' });
    const single = await runSearch(recipe, { kind: 'only', tags: ['en'] });
    expect(single.result.ok).toBe(true);
    expect(languageValues(single.stub.calls[0]?.url)).toEqual(['en']);

    const longer = await runSearch(recipe, { kind: 'only', tags: ['en', 'es'] });
    expect(longer.result.ok).toBe(false);
    if (longer.result.ok) return;
    expect(longer.result.error.code).toBe(RECIPE_ERROR_CODES.languageUnsupported);
    expect(longer.stub.calls).toHaveLength(0);

    const all = await runSearch(recipe, { kind: 'all' });
    expect(all.result.ok).toBe(false);
    if (all.result.ok) return;
    expect(all.result.error.code).toBe(RECIPE_ERROR_CODES.languageUnsupported);
    expect(all.stub.calls).toHaveLength(0);
  });

  it('repeated sends one value per selected language in user order', async () => {
    const recipe = searchRecipe({ mode: 'repeated', queryParam: 'language' });
    const { result, stub } = await runSearch(recipe, { kind: 'only', tags: ['es', 'en'] });
    expect(result.ok).toBe(true);
    expect(languageValues(stub.calls[0]?.url)).toEqual(['es', 'en']);
  });

  it('repeated all uses the declared languages, not an English default', async () => {
    const recipe = searchRecipe({ mode: 'repeated', queryParam: 'language' });
    const { result, stub } = await runSearch(recipe, { kind: 'all' });
    expect(result.ok).toBe(true);
    expect(languageValues(stub.calls[0]?.url)).toEqual(['en', 'es']);
  });

  it('maps a canonical tag back to the declared source wire code', async () => {
    const recipe = searchRecipe({ mode: 'one', queryParam: 'language' }, { 'es-la': 'es-419' });
    const { result, stub } = await runSearch(recipe, { kind: 'only', tags: ['es-419'] });
    expect(result.ok).toBe(true);
    expect(languageValues(stub.calls[0]?.url)).toEqual(['es-la']);
  });

  it('full-feed omits the parameter and filters chapters by mapped language', async () => {
    const stub = createStubRequest(singleResponse(CHAPTER_BODY));
    const only = await runRecipeOperation(
      chaptersRecipe(),
      'chapters',
      {},
      {
        request: stub.request,
        contentSelection: { kind: 'only', tags: ['en'] },
      },
    );
    expect(only.ok).toBe(true);
    if (!only.ok) return;
    expect(only.value.map((chapter) => chapter.language)).toEqual(['en']);
    expect(new URL(stub.calls[0]?.url ?? '').searchParams.has('language')).toBe(false);

    const all = await runRecipeOperation(
      chaptersRecipe(),
      'chapters',
      {},
      {
        request: createStubRequest(singleResponse(CHAPTER_BODY)).request,
        contentSelection: { kind: 'all' },
      },
    );
    expect(all.ok).toBe(true);
    if (!all.ok) return;
    expect(all.value.map((chapter) => chapter.language)).toEqual(['en', 'es']);
  });

  it('infers the declared language for single-language recipes without a per-chapter language field and passes localFilter (#912)', async () => {
    const singleLangRecipe = (languages: readonly string[]): JsonObject => ({
      schemaVersion: 2,
      id: `single-${languages.join('-')}`,
      name: 'Single language fixture',
      version: '2.0.0',
      source: 'https://example.com',
      domains: ['api.example.com'],
      languages,
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      capabilities: ['chapters'],
      operations: {
        chapters: {
          response: 'json',
          request: {
            method: 'GET',
            url: 'https://api.example.com/feed',
            params: {},
          },
          language: { mode: 'full-feed', localFilter: 'chapter-language' },
          items: 'json.data[]',
          map: {
            chapterId: 'id',
            releaseId: 'id',
            title: 'title',
            index: 'index',
          },
        },
      },
    });
    const noLangBody = JSON.stringify({
      data: [
        { id: 'ch-1', title: 'Chapter 1', index: 1 },
        { id: 'ch-2', title: 'Chapter 2', index: 2 },
      ],
    });

    const english = await runRecipeOperation(
      singleLangRecipe(['en']),
      'chapters',
      {},
      {
        request: createStubRequest(singleResponse(noLangBody)).request,
        contentSelection: { kind: 'only', tags: ['en'] },
      },
    );
    expect(english.ok).toBe(true);
    if (!english.ok) return;
    expect(english.value.map((chapter) => chapter.language)).toEqual(['en', 'en']);

    const spanish = await runRecipeOperation(
      singleLangRecipe(['es']),
      'chapters',
      {},
      {
        request: createStubRequest(singleResponse(noLangBody)).request,
        contentSelection: { kind: 'only', tags: ['es'] },
      },
    );
    expect(spanish.ok).toBe(true);
    if (!spanish.ok) return;
    expect(spanish.value.map((chapter) => chapter.language)).toEqual(['es', 'es']);

    const mismatch = await runRecipeOperation(
      singleLangRecipe(['es']),
      'chapters',
      {},
      {
        request: createStubRequest(singleResponse(noLangBody)).request,
        contentSelection: { kind: 'only', tags: ['en'] },
      },
    );
    expect(mismatch.ok).toBe(true);
    if (!mismatch.ok) return;
    expect(mismatch.value).toEqual([]);
  });

  it('keeps missing per-chapter language unset for multi-language recipes so localFilter does not guess (#912)', async () => {
    const bodyWithoutLanguage = JSON.stringify({
      data: [{ id: 'ch-1', title: 'No Language', index: 1 }],
    });
    const all = await runRecipeOperation(
      chaptersRecipe(),
      'chapters',
      {},
      {
        request: createStubRequest(singleResponse(bodyWithoutLanguage)).request,
        contentSelection: { kind: 'all' },
      },
    );
    expect(all.ok).toBe(true);
    if (!all.ok) return;
    expect(all.value[0]?.language).toBeUndefined();

    const filtered = await runRecipeOperation(
      chaptersRecipe(),
      'chapters',
      {},
      {
        request: createStubRequest(singleResponse(bodyWithoutLanguage)).request,
        contentSelection: { kind: 'only', tags: ['en'] },
      },
    );
    expect(filtered.ok).toBe(true);
    if (!filtered.ok) return;
    expect(filtered.value).toEqual([]);
  });
});
