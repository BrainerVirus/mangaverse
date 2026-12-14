import { describe, expect, it } from 'vitest';

import { RECIPE_LIMITS } from './constants.js';
import { runRecipeOperation } from './engine.js';
import { RECIPE_ERROR_CODES } from './errors.js';
import { validateRecipeDocument } from './schema.js';
import { createStubRequest, singleResponse } from './__tests__/support.js';

type JsonObject = Record<string, unknown>;

/** A chapters-only recipe that maps the S8 identity and language fields. */
function chaptersRecipe(extra: JsonObject = {}): JsonObject {
  return {
    schemaVersion: 1,
    id: 'identity-fixture',
    name: 'Identity fixture',
    version: '1.0.0',
    source: 'https://example.com',
    domains: ['api.example.com'],
    languages: ['en', 'es'],
    ...extra,
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    capabilities: ['chapters'],
    operations: {
      chapters: {
        response: 'json',
        request: {
          method: 'GET',
          url: 'https://api.example.com/chapters/{mangaId}',
          params: { mangaId: { type: 'string', minLength: 1, maxLength: 64 } },
        },
        items: 'json.data[]',
        map: {
          chapterId: 'id',
          releaseId: 'releaseId',
          language: 'language',
          title: 'title',
          index: { path: 'number', transform: 'number' },
        },
      },
    },
  };
}

interface ChapterEntry {
  readonly id: string;
  readonly releaseId?: string;
  readonly language?: string;
  readonly title?: string;
  readonly number?: number;
}

function body(entries: readonly ChapterEntry[]): string {
  return JSON.stringify({
    data: entries.map((entry) => ({
      id: entry.id,
      ...(entry.releaseId !== undefined ? { releaseId: entry.releaseId } : {}),
      ...(entry.language !== undefined ? { language: entry.language } : {}),
      title: entry.title ?? `Chapter ${entry.number ?? 1}`,
      number: entry.number ?? 1,
    })),
  });
}

async function run(recipe: unknown, entries: readonly ChapterEntry[]) {
  const stub = createStubRequest(singleResponse(body(entries)));
  return runRecipeOperation(recipe, 'chapters', { mangaId: 'm-1' }, { request: stub.request });
}

describe('chapter release identity', () => {
  it('Given same-number translations, When mapped, Then every release is kept', async () => {
    const result = await run(chaptersRecipe(), [
      { id: 'ch-en', releaseId: 'rel-en', language: 'en', number: 7 },
      { id: 'ch-es', releaseId: 'rel-es', language: 'es', number: 7 },
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // Deterministic tie-break: release id, so order never depends on the feed order.
    expect(result.value.map((chapter) => chapter.releaseId)).toEqual(['rel-en', 'rel-es']);
    expect(result.value.map((chapter) => chapter.language)).toEqual(['en', 'es']);
    expect(result.value.map((chapter) => chapter.index)).toEqual([7, 7]);
  });

  it('Given a repeated exact release, When mapped, Then it appears once', async () => {
    const result = await run(chaptersRecipe(), [
      { id: 'ch-a', releaseId: 'rel-a', language: 'pt-br', number: 3 },
      { id: 'ch-a', releaseId: 'rel-a', language: 'pt-BR', number: 3 },
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toHaveLength(1);
    expect(result.value[0]?.language).toBe('pt-BR');
  });

  it('Given no release field, When mapped, Then the request id is the release', async () => {
    const result = await run(chaptersRecipe(), [
      { id: 'ch-a', language: 'en', number: 1 },
      { id: 'ch-a', language: 'en', number: 2 },
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.map((chapter) => chapter.id)).toEqual(['ch-a']);
    expect(result.value[0]?.releaseId).toBeUndefined();
  });

  it('Given declared upstream aliases, When mapped, Then the alias is applied before Intl', async () => {
    const recipe = chaptersRecipe({ languageAliases: { 'es-la': 'es-419' } });
    const result = await run(recipe, [{ id: 'ch-a', language: 'es-la', number: 1 }]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value[0]?.language).toBe('es-419');
  });

  it('Given a display name instead of a code, When mapped, Then no language is invented', async () => {
    const result = await run(chaptersRecipe(), [{ id: 'ch-a', language: 'Spanish', number: 1 }]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value[0]?.language).toBeUndefined();
  });

  it('Given an oversized release id, When mapped, Then the recipe fails with a typed limit', async () => {
    const result = await run(chaptersRecipe(), [
      { id: 'ch-a', releaseId: 'r'.repeat(RECIPE_LIMITS.releaseIdLength + 1), number: 1 },
    ]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe(RECIPE_ERROR_CODES.stringLimit);
  });
});

describe('recipe language aliases', () => {
  it('Given a canonical target, When validating, Then the recipe loads', () => {
    expect(
      validateRecipeDocument(chaptersRecipe({ languageAliases: { 'es-la': 'es-419' } })).ok,
    ).toBe(true);
  });

  it('Given a non-canonical target, When validating, Then the recipe is refused', () => {
    const result = validateRecipeDocument(
      chaptersRecipe({ languageAliases: { 'es-la': 'es-la' } }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe(RECIPE_ERROR_CODES.invalid);
  });

  it('Given a duplicate alias key in another case, When validating, Then it is refused', () => {
    const result = validateRecipeDocument(
      chaptersRecipe({ languageAliases: { 'es-la': 'es-419', 'ES-LA': 'es-419' } }),
    );
    expect(result.ok).toBe(false);
  });

  it('Given an unrelated root field, When validating, Then it is still refused', () => {
    expect(validateRecipeDocument(chaptersRecipe({ unknownField: true })).ok).toBe(false);
  });
});
