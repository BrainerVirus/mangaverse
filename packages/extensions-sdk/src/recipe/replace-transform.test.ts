import type { AppResult } from '@app/shared';
import { describe, expect, it } from 'vitest';

import { RECIPE_LIMITS } from './constants.js';
import { runRecipeOperation } from './engine.js';
import { RECIPE_ERROR_CODES } from './errors.js';
import { validateRecipeDocument } from './schema.js';
import { applyRecipeTransform } from './transforms.js';
import { createStubRequest, singleResponse } from './__tests__/support.js';

type JsonObject = Record<string, unknown>;

function baseRecipe(map: JsonObject): JsonObject {
  return {
    schemaVersion: 2,
    id: 'replace-transform-fixture',
    name: 'Replace transform fixture',
    version: '2.0.0',
    source: 'https://example.com',
    domains: ['api.example.com'],
    languages: ['en'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    capabilities: ['detail'],
    operations: {
      detail: {
        response: 'json',
        request: {
          method: 'GET',
          url: 'https://api.example.com/manga/{mangaId}',
          params: { mangaId: { type: 'string' } },
        },
        items: 'json.data',
        map,
      },
    },
  };
}

function htmlRecipe(map: JsonObject): JsonObject {
  return {
    schemaVersion: 2,
    id: 'replace-transform-html',
    name: 'Replace transform HTML fixture',
    version: '2.0.0',
    source: 'https://example.com',
    domains: ['api.example.com'],
    languages: ['en'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    capabilities: ['search'],
    operations: {
      search: {
        response: 'html',
        request: {
          method: 'GET',
          url: 'https://api.example.com/search?q={query}',
          params: { query: { type: 'string', required: false, default: '' } },
        },
        items: '.card',
        map,
      },
    },
  };
}

function invalidPath(recipe: unknown): string {
  const result = validateRecipeDocument(recipe);
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected an invalid recipe');
  expect(result.error.code).toBe(RECIPE_ERROR_CODES.invalid);
  return typeof result.error.details?.path === 'string' ? result.error.details.path : '';
}

async function runDetail(map: JsonObject, data: unknown): Promise<AppResult<unknown>> {
  const stub = createStubRequest(singleResponse(JSON.stringify({ data })));
  return runRecipeOperation(
    baseRecipe(map),
    'detail',
    { mangaId: 'm1' },
    { request: stub.request },
  );
}

function replaced(pattern: string, replacement: string, value: unknown): AppResult<unknown> {
  return applyRecipeTransform({ name: 'replace', pattern, replacement }, value, {});
}

function errorCode(result: AppResult<unknown>): string {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected a failure');
  return result.error.code;
}

describe('v2 replace transform schema', () => {
  it('accepts the bounded replace descriptor in v2 JSON, template and HTML maps', () => {
    const json = baseRecipe({
      mangaId: 'id',
      title: { path: 'title', transform: { name: 'replace', pattern: 'old', replacement: 'new' } },
      description: {
        template: '{item}',
        transform: { name: 'replace', pattern: 'old', replacement: '' },
      },
    });
    expect(validateRecipeDocument(json).ok).toBe(true);

    const html = htmlRecipe({
      mangaId: { attr: 'data-id' },
      title: {
        selector: '.title',
        transform: { name: 'replace', pattern: 'old', replacement: 'new' },
      },
    });
    expect(validateRecipeDocument(html).ok).toBe(true);

    for (const transform of [
      { name: 'replace', pattern: 'x', replacement: 'y' },
      {
        name: 'replace',
        pattern: 'x'.repeat(RECIPE_LIMITS.transformPatternLength),
        replacement: 'y'.repeat(RECIPE_LIMITS.transformReplacementLength),
      },
      { name: 'replace', pattern: 'x', replacement: '' },
    ]) {
      const candidate = baseRecipe({
        mangaId: 'id',
        title: { path: 'title', transform: 'trim' },
      });
      const detail = (candidate['operations'] as JsonObject)['detail'] as JsonObject;
      (detail['map'] as JsonObject)['description'] = { path: 'value', transform };
      expect(validateRecipeDocument(candidate).ok).toBe(true);
    }
  });

  it.each([
    'replace',
    { name: 'replace' },
    { name: 'replace', pattern: '', replacement: 'x' },
    { name: 'replace', pattern: 'old' },
    {
      name: 'replace',
      pattern: 'x'.repeat(RECIPE_LIMITS.transformPatternLength + 1),
      replacement: 'y',
    },
    {
      name: 'replace',
      pattern: 'x',
      replacement: 'y'.repeat(RECIPE_LIMITS.transformReplacementLength + 1),
    },
    { name: 'replace', pattern: 'old', replacement: 'new', extra: true },
    { name: 'replace', pattern: 1, replacement: 'new' },
    { name: 'replace', pattern: 'old', replacement: null },
    { name: 'replace', pattern: ['old'], replacement: 'new' },
  ])('rejects malformed replace transform %j typed as invalid', (transform) => {
    const recipe = baseRecipe({
      mangaId: 'id',
      title: 'title',
      description: { path: 'value', transform },
    });
    expect(invalidPath(recipe)).toContain('operations.detail.map.description');
  });

  it('rejects every replace spelling in a v1 document typed as invalid', () => {
    for (const transform of ['replace', { name: 'replace', pattern: 'old', replacement: 'new' }]) {
      const recipe = baseRecipe({
        mangaId: 'id',
        title: { path: 'title', transform },
      });
      recipe['schemaVersion'] = 1;
      expect(invalidPath(recipe)).toContain('operations.detail.map.title');
    }
  });
});

describe('v2 replace transform execution', () => {
  it('replaces every non-overlapping literal occurrence left to right in one pass', () => {
    expect(replaced('a', 'x', 'a-b-a')).toEqual({ ok: true, value: 'x-b-x' });
    expect(replaced('aa', 'b', 'aaaa')).toEqual({ ok: true, value: 'bb' });
    expect(replaced('aba', 'X', 'ababa')).toEqual({ ok: true, value: 'Xba' });
    expect(replaced('old', 'new', 'no match')).toEqual({ ok: true, value: 'no match' });
    expect(replaced('prefix', '', 'prefix title')).toEqual({ ok: true, value: ' title' });
  });

  it('never rescans replacement text and appends it literally without $-patterns', () => {
    expect(replaced('a', 'aa', 'aaa')).toEqual({ ok: true, value: 'aaaaaa' });
    expect(replaced('x', 'x', 'x')).toEqual({ ok: true, value: 'x' });
    const specialReplacement = "$&$1$$$`$'";
    expect(replaced('a', specialReplacement, 'a')).toEqual({
      ok: true,
      value: specialReplacement,
    });
    expect(replaced('[a-z]+', '.', '[a-z]+')).toEqual({ ok: true, value: '.' });
  });

  it('matches literal UTF-16 text across unicode and emoji boundaries', () => {
    expect(replaced('😀', '😁', '😀-😀')).toEqual({ ok: true, value: '😁-😁' });
    expect(replaced('😀', 'x', '😀😀')).toEqual({ ok: true, value: 'xx' });
    expect(replaced('é', 'e', 'café')).toEqual({ ok: true, value: 'cafe' });
    expect(replaced('e\u0301', 'e', 'cafe\u0301')).toEqual({ ok: true, value: 'cafe' });
  });

  it('omits non-string values and rejects an empty pattern at runtime', () => {
    for (const value of [42, null, undefined, {}, ['a']]) {
      expect(replaced('a', 'b', value)).toEqual({ ok: true, value: undefined });
    }
    expect(
      applyRecipeTransform({ name: 'replace', pattern: '', replacement: 'b' } as never, 'a', {}),
    ).toEqual({ ok: true, value: undefined });
  });

  it('pins input and output cap edges with typed limit.string details', () => {
    const maxInput = 'xxxx'.repeat(RECIPE_LIMITS.transformInputLength / 4);
    expect(maxInput.length).toBe(RECIPE_LIMITS.transformInputLength);
    expect(replaced('xxxx', 'y', maxInput)).toEqual({
      ok: true,
      value: 'y'.repeat(RECIPE_LIMITS.transformInputLength / 4),
    });

    const overInput = `${maxInput}x`;
    const inputError = replaced('x', '', overInput);
    expect(errorCode(inputError)).toBe(RECIPE_ERROR_CODES.stringLimit);
    if (inputError.ok) return;
    expect(inputError.error.details).toEqual({
      transform: 'replace',
      bound: 'input',
      limit: RECIPE_LIMITS.transformInputLength,
      size: RECIPE_LIMITS.transformInputLength + 1,
    });

    const exactOutput = 'a'.repeat(RECIPE_LIMITS.transformOutputLength / 2);
    expect(replaced('a', 'bb', exactOutput)).toEqual({
      ok: true,
      value: 'b'.repeat(RECIPE_LIMITS.transformOutputLength),
    });

    const overOutput = 'a'.repeat(2_731);
    const outputError = replaced('a', 'bbb', overOutput);
    expect(errorCode(outputError)).toBe(RECIPE_ERROR_CODES.stringLimit);
    if (outputError.ok) return;
    expect(outputError.error.details).toEqual({
      transform: 'replace',
      bound: 'output',
      limit: RECIPE_LIMITS.transformOutputLength,
      size: RECIPE_LIMITS.transformOutputLength + 1,
    });

    const hugeOutput = replaced(
      'a',
      'b'.repeat(RECIPE_LIMITS.transformReplacementLength),
      'a'.repeat(RECIPE_LIMITS.transformInputLength),
    );
    expect(errorCode(hugeOutput)).toBe(RECIPE_ERROR_CODES.stringLimit);
    if (hugeOutput.ok) return;
    expect(hugeOutput.error.details?.size).toBe(
      RECIPE_LIMITS.transformInputLength * RECIPE_LIMITS.transformReplacementLength,
    );
  });

  it('pins a v2 detail golden and an HTML map golden', async () => {
    const detail = await runDetail(
      {
        mangaId: 'id',
        title: { path: 'title', transform: { name: 'replace', pattern: 'Sub', replacement: '' } },
        description: {
          path: 'description',
          transform: { name: 'replace', pattern: '&', replacement: 'and' },
        },
      },
      { id: 'm1', title: 'Sub Title', description: 'A&B&C' },
    );
    expect(detail.ok).toBe(true);
    if (!detail.ok) return;
    expect(detail.value).toEqual({
      providerMangaId: 'm1',
      titles: [{ value: ' Title' }],
      description: 'AandBandC',
    });

    const missing = await runDetail(
      {
        mangaId: 'id',
        title: { path: 'title', transform: { name: 'replace', pattern: 'a', replacement: 'b' } },
      },
      { id: 'm1', title: 7 },
    );
    expect(errorCode(missing)).toBe(RECIPE_ERROR_CODES.parseMissing);

    const stub = createStubRequest(
      singleResponse(
        '<div class="card" data-id="id-1"><a href="old://cover.jpg">Old Title</a></div>',
      ),
    );
    const html = await runRecipeOperation(
      htmlRecipe({
        mangaId: {
          attr: 'data-id',
          transform: { name: 'replace', pattern: 'id-', replacement: '' },
        },
        title: {
          selector: 'a',
          attr: 'href',
          transform: { name: 'replace', pattern: 'old://', replacement: 'https://' },
        },
      }),
      'search',
      {},
      { request: stub.request },
    );
    expect(html.ok).toBe(true);
    if (!html.ok) return;
    expect(html.value).toEqual({
      items: [{ providerMangaId: '1', title: 'https://cover.jpg' }],
    });
  });
});
