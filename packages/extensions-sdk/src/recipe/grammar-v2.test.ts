import type { AppResult } from '@app/shared';
import { describe, expect, it } from 'vitest';

import { RECIPE_LIMITS } from './constants.js';
import { runRecipeOperation } from './engine.js';
import { RECIPE_ERROR_CODES } from './errors.js';
import { validateRecipeDocument } from './schema.js';
import { parseSelector } from './selectors.js';
import { applyRecipeTransform } from './transforms.js';
import { createStubRequest, loadJson, singleResponse } from './__tests__/support.js';

type JsonObject = Record<string, unknown>;

function detailRecipe(map: JsonObject): JsonObject {
  return {
    schemaVersion: 2,
    id: 'grammar-v2-detail',
    name: 'Grammar v2 detail fixture',
    version: '2.0.0',
    source: 'https://example.com',
    domains: ['api.example.com', 'cdn.example.com'],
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
        baseUrl: 'https://cdn.example.com/',
        items: 'json.data',
        map,
      },
    },
  };
}

function htmlRecipe(items: string, map: JsonObject): JsonObject {
  return {
    schemaVersion: 2,
    id: 'grammar-v2-html',
    name: 'Grammar v2 HTML fixture',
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
        items,
        map,
      },
    },
  };
}

function cloneRecipe(recipe: JsonObject): JsonObject {
  return structuredClone(recipe);
}

function invalidPath(recipe: unknown): string {
  const result = validateRecipeDocument(recipe);
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected an invalid recipe');
  expect(result.error.code).toBe(RECIPE_ERROR_CODES.invalid);
  return typeof result.error.details?.path === 'string' ? result.error.details.path : '';
}

async function runDetail(recipe: unknown, data: unknown) {
  const stub = createStubRequest(singleResponse(JSON.stringify({ data })));
  const result = await runRecipeOperation(
    recipe,
    'detail',
    { mangaId: 'm1' },
    {
      request: stub.request,
    },
  );
  return { result, stub };
}

async function runHtmlWith(items: string, map: JsonObject, body: string) {
  const recipe = htmlRecipe(items, map);
  const stub = createStubRequest(singleResponse(body));
  const result = await runRecipeOperation(recipe, 'search', {}, { request: stub.request });
  return { result, stub };
}

function errorCode(result: AppResult<unknown>): string {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected a failure');
  return result.error.code;
}

function detailValue(result: AppResult<unknown>): Record<string, unknown> {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error('expected a successful result');
  return result.value as Record<string, unknown>;
}

function searchItems(result: AppResult<unknown>): unknown {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error('expected a successful search');
  return result.value;
}

describe('v2 grammar schema', () => {
  it('accepts firstWhere, sortBy, select, order and the bounded transform descriptors', () => {
    const recipe = detailRecipe({
      mangaId: 'id',
      title: 'title',
      coverUrl: {
        path: 'relationships',
        firstWhere: { field: 'type', equals: 'cover_art', select: 'attributes.fileName' },
        transform: 'absolute-url',
      },
      description: { path: 'relationships', sortBy: 'attributes.order', order: 'desc' },
      contentRating: {
        path: 'relationships',
        sortBy: 'attributes.order',
        select: 'attributes.name',
        transform: { name: 'path-segment', index: 1 },
      },
      tags: { path: 'parts', transform: { name: 'split', separator: '/', index: 1 } },
    });
    expect(validateRecipeDocument(recipe).ok).toBe(true);

    for (const transform of [
      'path-segment',
      'base64',
      'base64-decode',
      { name: 'path-segment', index: 0 },
      { name: 'path-segment', index: RECIPE_LIMITS.transformParts - 1 },
      { name: 'split', separator: '/', index: 0 },
      { name: 'split', separator: '::', index: RECIPE_LIMITS.transformParts - 1 },
    ]) {
      const candidate = detailRecipe({ mangaId: 'id', title: 'title' });
      const detail = (candidate['operations'] as JsonObject)['detail'] as JsonObject;
      (detail['map'] as JsonObject)['description'] = { path: 'value', transform };
      expect(validateRecipeDocument(candidate).ok).toBe(true);
    }
  });

  it('accepts the extended CSS v2 selectors on items and map selectors', () => {
    for (const selector of [
      'h2:not(.draft)',
      'li:nth-child(2)',
      'li:nth-child(odd)',
      'li:nth-child(even)',
      'li:nth-child(2n+1)',
      'li:nth-child(-n+3)',
      'a + b',
      'a ~ b',
      'div:contains(x)',
      'div:contains("two words")',
      'div:has(a)',
    ]) {
      const recipe = htmlRecipe(selector, {
        mangaId: { selector: 'h2:not(.draft)', attr: 'data-id' },
        title: { selector: 'a + b, a ~ b, div:contains(x), div:has(a)' },
      });
      expect(validateRecipeDocument(recipe).ok).toBe(true);
    }
  });

  it.each([
    { path: 'relationships', order: 'asc' },
    { path: 'relationships', select: 'attributes.name' },
    {
      path: 'relationships',
      sortBy: 'attributes.order',
      firstWhere: { field: 'type', equals: 'a' },
      select: 'attributes.name',
    },
    { path: 'relationships', firstWhere: { field: 'type' } },
    { path: 'relationships', firstWhere: { equals: 'a' } },
    { path: 'relationships', firstWhere: { field: 'type', equals: { nested: true } } },
    { path: 'relationships', firstWhere: { field: 'type', equals: 'a', extra: 1 } },
    { path: 'relationships', firstWhere: { field: 'bad path!', equals: 'a' } },
    { path: 'relationships', sortBy: 'bad path!' },
    { path: 'relationships', sortBy: 'attributes.order', transform: 'firstWhere' },
  ])('rejects malformed v2 selection shape %j', (selection) => {
    const recipe = detailRecipe({ mangaId: 'id', title: selection });
    expect(invalidPath(recipe)).toContain('operations.detail.map.title');
  });

  it('rejects a sortBy selection without a path', () => {
    const recipe = detailRecipe({ mangaId: 'id', title: { sortBy: 'attributes.title' } });
    expect(invalidPath(recipe)).toContain('operations.detail.map.title');
  });

  it.each([
    'unknown-transform',
    { name: 'split' },
    { name: 'split', separator: '', index: 0 },
    { name: 'split', separator: 'x'.repeat(RECIPE_LIMITS.transformSeparatorLength + 1), index: 0 },
    { name: 'split', separator: '/', index: -1 },
    { name: 'split', separator: '/', index: 1.5 },
    { name: 'split', separator: '/', index: RECIPE_LIMITS.transformParts },
    { name: 'path-segment', index: RECIPE_LIMITS.transformParts },
    { name: 'path-segment', index: -1 },
    { name: 'path-segment', extra: true },
    { name: 'base64', unpadded: true },
    { name: 'unknown', index: 0 },
  ])('rejects malformed v2 transform descriptor %j', (transform) => {
    const recipe = detailRecipe({
      mangaId: 'id',
      title: 'title',
      description: { path: 'value', transform },
    });
    expect(invalidPath(recipe)).toContain('operations.detail.map.description');
  });

  it.each([
    'h2:not()',
    'h2:not(a b)',
    'h2:not(:not(a))',
    'h2:not(a > b)',
    'h2:not(.a, .b)',
    'li:nth-child(0)',
    'li:nth-child(nope)',
    'li:nth-child(2n+)',
    'li:nth-child(n+n)',
    'li:nth-child()',
    'div:contains()',
    'div:contains("unterminated)',
    'div:contains(unterminated',
    'div:has()',
    'div:has(:has(a))',
    'div:has(a b)',
    'div:has(> a)',
    'div:has(a > b)',
    'div:unknown(x)',
    'a +',
    'a ~',
    ':not(.a):not(.b):not(.c):not(.d):not(.e)',
  ])('rejects malformed or unbounded v2 selector %j', (selector) => {
    const recipe = htmlRecipe('.card', {
      mangaId: { attr: 'data-id' },
      title: { selector },
    });
    expect(invalidPath(recipe)).toContain('operations.search.map.title.selector');
    expect(parseSelector(selector, { extended: true }).ok).toBe(false);
  });

  it('rejects every v2-only construct in a v1 document typed as invalid', () => {
    const v1Base = (): JsonObject => {
      const recipe = detailRecipe({ mangaId: 'id', title: 'title' });
      recipe['schemaVersion'] = 1;
      recipe['languages'] = ['en'];
      const detail = (recipe['operations'] as JsonObject)['detail'] as JsonObject;
      delete detail['baseUrl'];
      return recipe;
    };

    const firstWhere = v1Base();
    ((firstWhere['operations'] as JsonObject)['detail'] as JsonObject)['map'] = {
      mangaId: 'id',
      title: { path: 'relationships', firstWhere: { field: 'type', equals: 'cover_art' } },
    };
    expect(invalidPath(firstWhere)).toContain('operations.detail.map.title');

    const sortBy = v1Base();
    ((sortBy['operations'] as JsonObject)['detail'] as JsonObject)['map'] = {
      mangaId: 'id',
      title: { path: 'relationships', sortBy: 'attributes.title' },
    };
    expect(invalidPath(sortBy)).toContain('operations.detail.map.title');

    for (const transform of [
      'path-segment',
      'base64',
      'base64-decode',
      { name: 'split', separator: '/', index: 1 },
      { name: 'path-segment', index: 1 },
    ]) {
      const recipe = v1Base();
      ((recipe['operations'] as JsonObject)['detail'] as JsonObject)['map'] = {
        mangaId: 'id',
        title: { path: 'title', transform },
      };
      expect(invalidPath(recipe)).toContain('operations.detail.map.title');
    }

    for (const selector of [
      'h2:not(.draft)',
      'li:nth-child(2)',
      'a + b',
      'a ~ b',
      'div:contains(x)',
      'div:has(a)',
    ]) {
      const recipe = htmlRecipe('.card', {
        mangaId: { attr: 'data-id' },
        title: { selector },
      });
      recipe['schemaVersion'] = 1;
      expect(invalidPath(recipe)).toContain('operations.search.map.title.selector');
    }
  });
});

describe('v2 firstWhere and sortBy execution', () => {
  it('selects the first cover relationship regardless of position and omits an absent cover', async () => {
    const recipe = detailRecipe({
      mangaId: 'id',
      title: 'title',
      coverUrl: {
        path: 'relationships',
        firstWhere: { field: 'type', equals: 'cover_art', select: 'attributes.fileName' },
        transform: 'absolute-url',
      },
    });
    const first = await runDetail(recipe, {
      id: 'm1',
      title: 'Manga',
      relationships: [
        { type: 'author', attributes: { fileName: 'wrong.jpg' } },
        { type: 'cover_art', attributes: { fileName: 'first.jpg' } },
        { type: 'cover_art', attributes: { fileName: 'second.jpg' } },
      ],
    });
    expect(detailValue(first.result)).toEqual({
      providerMangaId: 'm1',
      titles: [{ value: 'Manga' }],
      coverUrl: 'https://cdn.example.com/first.jpg',
    });

    const reordered = await runDetail(recipe, {
      id: 'm1',
      title: 'Manga',
      relationships: [
        { type: 'cover_art', attributes: { fileName: 'old.jpg' } },
        { type: 'cover_art', attributes: { fileName: 'new.jpg' } },
        { type: 'author', attributes: { fileName: 'wrong.jpg' } },
      ],
    });
    expect(detailValue(reordered.result)['coverUrl']).toBe('https://cdn.example.com/old.jpg');

    const absent = await runDetail(recipe, {
      id: 'm1',
      title: 'Manga',
      relationships: [{ type: 'author', attributes: { fileName: 'wrong.jpg' } }],
    });
    expect(detailValue(absent.result)).toEqual({
      providerMangaId: 'm1',
      titles: [{ value: 'Manga' }],
    });
  });

  it('matches typed literals strictly and fails a required field when nothing matches', async () => {
    const numeric = detailRecipe({
      mangaId: 'id',
      title: {
        path: 'relationships',
        firstWhere: { field: 'attributes.order', equals: 1, select: 'attributes.name' },
      },
    });
    const wrongType = await runDetail(numeric, {
      id: 'm1',
      relationships: [{ attributes: { order: '1', name: 'StringOne' } }],
    });
    expect(errorCode(wrongType.result)).toBe(RECIPE_ERROR_CODES.parseMissing);

    const rightType = await runDetail(numeric, {
      id: 'm1',
      relationships: [
        { attributes: { order: '1', name: 'StringOne' } },
        { attributes: { order: 1, name: 'NumberOne' } },
      ],
    });
    expect(detailValue(rightType.result)['titles']).toEqual([{ value: 'NumberOne' }]);

    const nullMatch = detailRecipe({
      mangaId: 'id',
      title: {
        path: 'relationships',
        firstWhere: { field: 'attributes.order', equals: null, select: 'attributes.name' },
      },
    });
    const explicitNull = await runDetail(nullMatch, {
      id: 'm1',
      relationships: [
        { attributes: { name: 'Missing' } },
        { attributes: { order: null, name: 'Null' } },
      ],
    });
    expect(detailValue(explicitNull.result)['titles']).toEqual([{ value: 'Null' }]);
  });

  it('sorts stably with deterministic missing-field behavior and typed ordering', async () => {
    const recipe = detailRecipe({
      mangaId: 'id',
      title: 'title',
      tags: {
        path: 'relationships',
        sortBy: 'attributes.order',
        select: 'attributes.name',
      },
    });
    const data = {
      id: 'm1',
      title: 'Manga',
      relationships: [
        { attributes: { name: 'Zed', order: 2 } },
        { attributes: { name: 'Amy', order: 1 } },
        { attributes: { name: 'NoOrder' } },
        { attributes: { name: 'NullOrder', order: null } },
        { attributes: { name: 'AmyTie', order: 1 } },
        { attributes: { name: 'Bool', order: true } },
      ],
    };
    const ascending = await runDetail(recipe, data);
    expect(detailValue(ascending.result)['tags']).toEqual([
      { id: 'amy', label: 'Amy' },
      { id: 'amytie', label: 'AmyTie' },
      { id: 'zed', label: 'Zed' },
      { id: 'bool', label: 'Bool' },
      { id: 'noorder', label: 'NoOrder' },
      { id: 'nullorder', label: 'NullOrder' },
    ]);

    const descendingRecipe = cloneRecipe(recipe);
    const descendingMap = ((descendingRecipe['operations'] as JsonObject)['detail'] as JsonObject)[
      'map'
    ] as JsonObject;
    (descendingMap['tags'] as JsonObject)['order'] = 'desc';
    const descending = await runDetail(descendingRecipe, data);
    expect(detailValue(descending.result)['tags']).toEqual([
      { id: 'bool', label: 'Bool' },
      { id: 'zed', label: 'Zed' },
      { id: 'amy', label: 'Amy' },
      { id: 'amytie', label: 'AmyTie' },
      { id: 'noorder', label: 'NoOrder' },
      { id: 'nullorder', label: 'NullOrder' },
    ]);
  });

  it('applies sortBy before firstWhere and supports flattened lists', async () => {
    const recipe = detailRecipe({
      mangaId: 'id',
      title: 'title',
      description: {
        path: 'relationships',
        sortBy: 'attributes.order',
        firstWhere: { field: 'type', equals: 'author', select: 'attributes.name' },
      },
    });
    const sorted = await runDetail(recipe, {
      id: 'm1',
      title: 'Manga',
      relationships: [
        { type: 'author', attributes: { order: 2, name: 'Zed' } },
        { type: 'author', attributes: { order: 1, name: 'Amy' } },
      ],
    });
    expect(detailValue(sorted.result)['description']).toBe('Amy');

    const flattened = detailRecipe({
      mangaId: 'id',
      title: 'title',
      description: {
        path: 'relationships[]',
        firstWhere: { field: 'type', equals: 'cover_art', select: 'attributes.name' },
      },
    });
    const flatResult = await runDetail(flattened, {
      id: 'm1',
      title: 'Manga',
      relationships: [
        { type: 'author', attributes: { name: 'Author' } },
        { type: 'cover_art', attributes: { name: 'Cover' } },
      ],
    });
    expect(detailValue(flatResult.result)['description']).toBe('Cover');
  });

  it('denies an over-bound selection list typed', async () => {
    const recipe = detailRecipe({
      mangaId: 'id',
      title: 'title',
      coverUrl: {
        path: 'relationships',
        firstWhere: { field: 'type', equals: 'cover_art', select: 'attributes.fileName' },
      },
    });
    const relationships = Array.from({ length: RECIPE_LIMITS.selectionList + 1 }, () => ({
      type: 'author',
    }));
    const result = await runDetail(recipe, { id: 'm1', title: 'Manga', relationships });
    expect(errorCode(result.result)).toBe(RECIPE_ERROR_CODES.itemLimit);
    if (result.result.ok) return;
    expect(result.result.error.details?.limit).toBe(RECIPE_LIMITS.selectionList);

    const sorting = detailRecipe({
      mangaId: 'id',
      title: 'title',
      tags: { path: 'relationships', sortBy: 'type', select: 'type' },
    });
    const sortResult = await runDetail(sorting, { id: 'm1', title: 'Manga', relationships });
    expect(errorCode(sortResult.result)).toBe(RECIPE_ERROR_CODES.itemLimit);
  });
});

describe('v2 bounded transforms', () => {
  it('pins path-segment, split, base64 and base64-decode goldens', async () => {
    const url = 'https://site.example.com/series/uikn3xv/villain?x=1';
    const pathSegment = await runDetail(
      detailRecipe({
        mangaId: 'id',
        title: { path: 'url', transform: 'path-segment' },
        description: { path: 'url', transform: { name: 'path-segment', index: 1 } },
      }),
      { id: 'm1', url },
    );
    expect(detailValue(pathSegment.result)).toEqual({
      providerMangaId: 'm1',
      titles: [{ value: 'series' }],
      description: 'uikn3xv',
    });

    const split = await runDetail(
      detailRecipe({
        mangaId: 'id',
        title: { path: 'parts', transform: { name: 'split', separator: '/', index: 2 } },
      }),
      { id: 'm1', parts: '/one/two/three/four' },
    );
    expect(detailValue(split.result)).toEqual({
      providerMangaId: 'm1',
      titles: [{ value: 'two' }],
    });

    const base64 = await runDetail(
      detailRecipe({ mangaId: 'id', title: { path: 'text', transform: 'base64' } }),
      { id: 'm1', text: 'Hello ✓' },
    );
    expect(detailValue(base64.result)).toEqual({
      providerMangaId: 'm1',
      titles: [{ value: 'SGVsbG8g4pyT' }],
    });

    const base64Decode = await runDetail(
      detailRecipe({ mangaId: 'id', title: { path: 'encoded', transform: 'base64-decode' } }),
      { id: 'm1', encoded: '  SGVsbG8g4pyT  ' },
    );
    expect(detailValue(base64Decode.result)).toEqual({
      providerMangaId: 'm1',
      titles: [{ value: 'Hello ✓' }],
    });

    expect(applyRecipeTransform('path-segment', '/series/uikn3xv/villain', {})).toEqual({
      ok: true,
      value: 'series',
    });
    expect(
      applyRecipeTransform({ name: 'path-segment', index: 1 }, 'series/uikn3xv?x=1', {}),
    ).toEqual({ ok: true, value: 'uikn3xv' });
    expect(
      applyRecipeTransform({ name: 'split', separator: '/', index: 1 }, 'one/two/three', {}),
    ).toEqual({ ok: true, value: 'two' });
    expect(applyRecipeTransform('base64', 'Hello ✓', {})).toEqual({
      ok: true,
      value: 'SGVsbG8g4pyT',
    });
    expect(applyRecipeTransform('base64-decode', 'SGVsbG8', {})).toEqual({
      ok: true,
      value: 'Hello',
    });
    expect(applyRecipeTransform({ name: 'path-segment', index: 99 }, 'a/b', {})).toEqual({
      ok: true,
      value: undefined,
    });
    expect(applyRecipeTransform({ name: 'split', separator: '/', index: 99 }, 'a/b', {})).toEqual({
      ok: true,
      value: undefined,
    });
    expect(applyRecipeTransform({ name: 'path-segment', index: 1 }, '/a//b', {})).toEqual({
      ok: true,
      value: 'b',
    });
  });

  it('omits unproducible transform values and rejects invalid base64/UTF-8', async () => {
    const recipe = detailRecipe({
      mangaId: 'id',
      title: 'title',
      description: { path: 'encoded', transform: 'base64-decode' },
    });
    for (const encoded of ['***', 'A', 'AB==', '//8=', 'gA==']) {
      const result = await runDetail(recipe, { id: 'm1', title: 'Manga', encoded });
      expect(detailValue(result.result)['description']).toBeUndefined();
    }
    const valid = await runDetail(recipe, { id: 'm1', title: 'Manga', encoded: 'SGVsbG8=' });
    expect(detailValue(valid.result)['description']).toBe('Hello');

    const required = detailRecipe({
      mangaId: 'id',
      title: { path: 'encoded', transform: 'base64-decode' },
    });
    const failed = await runDetail(required, { id: 'm1', encoded: '***' });
    expect(errorCode(failed.result)).toBe(RECIPE_ERROR_CODES.parseMissing);

    expect(applyRecipeTransform('base64-decode', '/w==', {})).toEqual({
      ok: true,
      value: undefined,
    });
    expect(applyRecipeTransform({ name: 'split', separator: '/', index: 2 }, 'a/b', {})).toEqual({
      ok: true,
      value: undefined,
    });
  });

  it('denies transform input and output over the bounds typed', async () => {
    const longInput = detailRecipe({
      mangaId: 'id',
      title: 'title',
      description: { path: 'value', transform: 'path-segment' },
    });
    const inputResult = await runDetail(longInput, {
      id: 'm1',
      title: 'Manga',
      value: '/'.repeat(RECIPE_LIMITS.transformInputLength + 1),
    });
    expect(errorCode(inputResult.result)).toBe(RECIPE_ERROR_CODES.stringLimit);
    if (inputResult.result.ok) return;
    expect(inputResult.result.error.details?.bound).toBe('input');

    const longOutput = detailRecipe({
      mangaId: 'id',
      title: 'title',
      description: { path: 'value', transform: 'path-segment' },
    });
    const outputResult = await runDetail(longOutput, {
      id: 'm1',
      title: 'Manga',
      value: `/${'a'.repeat(RECIPE_LIMITS.transformOutputLength + 1)}/tail`,
    });
    expect(errorCode(outputResult.result)).toBe(RECIPE_ERROR_CODES.stringLimit);
    if (outputResult.result.ok) return;
    expect(outputResult.result.error.details?.bound).toBe('output');

    const encodeResult = await runDetail(
      detailRecipe({
        mangaId: 'id',
        title: { path: 'value', transform: 'base64' },
      }),
      { id: 'm1', value: 'x'.repeat(7000) },
    );
    expect(errorCode(encodeResult.result)).toBe(RECIPE_ERROR_CODES.stringLimit);
  });

  it('keeps document cycles and deep JSON bounded typed', async () => {
    const cyclic = detailRecipe({ mangaId: 'id', title: 'title' }) as JsonObject;
    (cyclic['operations'] as JsonObject)['self'] = cyclic;
    const cyclicResult = validateRecipeDocument(cyclic);
    expect(cyclicResult.ok).toBe(false);
    if (cyclicResult.ok) return;
    expect(cyclicResult.error.code).toBe(RECIPE_ERROR_CODES.invalid);

    const deep = '['.repeat(100) + ']'.repeat(100);
    const stub = createStubRequest(singleResponse(deep));
    const result = await runRecipeOperation(
      detailRecipe({ mangaId: 'id', title: 'title' }),
      'detail',
      { mangaId: 'm1' },
      { request: stub.request },
    );
    expect(errorCode(result)).toBe(RECIPE_ERROR_CODES.parseInvalid);
  });
});

describe('extended CSS v2 execution', () => {
  const HTML = `<html><body>
    <div class="cards">
      <article class="card" data-id="one"><h2 class="title live" data-id="one">Alpha</h2><p class="desc">First</p><span class="tag">draft</span></article>
      <article class="card draft" data-id="two"><h2 class="title" data-id="two">Beta</h2><p class="desc">Second</p></article>
      <article class="card" data-id="three"><h2 class="title" data-id="three">Gamma</h2><span class="tag">live</span></article>
    </div>
    <ul class="list">
      <li data-id="l1">One</li>
      <li data-id="l2">Two</li>
      <li data-id="l3">Three</li>
    </ul>
    <div class="wrap"><section><a class="a" href="/series/uikn3xv/villain" data-id="link">A</a><b class="b" data-id="after">B</b><i class="later" data-id="later">Later</i></section></div>
  </body></html>`;

  function htmlMap(): JsonObject {
    return {
      mangaId: { attr: 'data-id' },
      title: { selector: 'h2' },
    };
  }

  function textMap(): JsonObject {
    return {
      mangaId: { attr: 'data-id' },
      title: {},
    };
  }

  it('matches :not, :nth-child, sibling combinators, :contains and :has in pinned goldens', async () => {
    const notDraft = await runHtmlWith(
      'article.card:not(.draft)',
      {
        mangaId: { attr: 'data-id' },
        title: { selector: 'h2' },
      },
      HTML,
    );
    expect(searchItems(notDraft.result)).toEqual({
      items: [
        { providerMangaId: 'one', title: 'Alpha' },
        { providerMangaId: 'three', title: 'Gamma' },
      ],
    });

    for (const selector of ['.list li:nth-child(2)', '.list li:nth-child(even)']) {
      const result = await runHtmlWith(selector, textMap(), HTML);
      expect(searchItems(result.result)).toEqual({
        items: [{ providerMangaId: 'l2', title: 'Two' }],
      });
    }
    for (const selector of ['.list li:nth-child(odd)', '.list li:nth-child(2n+1)']) {
      const result = await runHtmlWith(selector, textMap(), HTML);
      expect(searchItems(result.result)).toEqual({
        items: [
          { providerMangaId: 'l1', title: 'One' },
          { providerMangaId: 'l3', title: 'Three' },
        ],
      });
    }
    const boundedNth = await runHtmlWith('.list li:nth-child(-n+3)', textMap(), HTML);
    expect(searchItems(boundedNth.result)).toEqual({
      items: [
        { providerMangaId: 'l1', title: 'One' },
        { providerMangaId: 'l2', title: 'Two' },
        { providerMangaId: 'l3', title: 'Three' },
      ],
    });

    const adjacent = await runHtmlWith('a + b', textMap(), HTML);
    expect(searchItems(adjacent.result)).toEqual({
      items: [{ providerMangaId: 'after', title: 'B' }],
    });

    const general = await runHtmlWith('a ~ .later', textMap(), HTML);
    expect(searchItems(general.result)).toEqual({
      items: [{ providerMangaId: 'later', title: 'Later' }],
    });

    const contains = await runHtmlWith('.list li:contains(Two)', textMap(), HTML);
    expect(searchItems(contains.result)).toEqual({
      items: [{ providerMangaId: 'l2', title: 'Two' }],
    });

    const quoted = await runHtmlWith('article:contains("Second")', htmlMap(), HTML);
    expect(searchItems(quoted.result)).toEqual({
      items: [{ providerMangaId: 'two', title: 'Beta' }],
    });

    const caseSensitive = await runHtmlWith('.list li:contains(two)', textMap(), HTML);
    expect(searchItems(caseSensitive.result)).toEqual({ items: [] });

    const hasTag = await runHtmlWith('article:has(.tag)', htmlMap(), HTML);
    expect(searchItems(hasTag.result)).toEqual({
      items: [
        { providerMangaId: 'one', title: 'Alpha' },
        { providerMangaId: 'three', title: 'Gamma' },
      ],
    });

    const mapSelector = await runHtmlWith(
      '.wrap',
      {
        mangaId: { selector: 'section:has(.b) > .a', attr: 'data-id' },
        title: { selector: 'section:has(.b) > .a' },
      },
      HTML,
    );
    expect(searchItems(mapSelector.result)).toEqual({
      items: [{ providerMangaId: 'link', title: 'A' }],
    });
  });

  it('supports new transforms in HTML maps', async () => {
    const body = `<div class="wrap"><a class="a" href="/series/uikn3xv/villain" data-token="SGVsbG8g4pyT">A</a></div>`;
    const result = await runHtmlWith(
      '.wrap a',
      {
        mangaId: { attr: 'data-token', transform: 'base64-decode' },
        title: { attr: 'href', transform: { name: 'path-segment', index: 1 } },
      },
      body,
    );
    expect(searchItems(result.result)).toEqual({
      items: [{ providerMangaId: 'Hello ✓', title: 'uikn3xv' }],
    });
  });

  it('shares the node budget across extended matching and denies pathological walks typed', async () => {
    const spans = Array.from(
      { length: RECIPE_LIMITS.selectorNodes + 50 },
      () => '<span></span>',
    ).join('');
    const body = `<div class="root">${spans}</div>`;
    const result = await runHtmlWith(
      'div.root:has(span)',
      { mangaId: { attr: 'data-id' }, title: { selector: 'span' } },
      body,
    );
    expect(errorCode(result.result)).toBe(RECIPE_ERROR_CODES.selectorLimit);
  });

  it('denies the text budget of :contains typed and applies the budget to map selectors', async () => {
    const text = 'x'.repeat(RECIPE_LIMITS.selectorTextChars + 1);
    const body = `<div class="card" data-id="one"><h2 class="title">Alpha</h2><div class="blob">${text}</div></div>`;
    const textResult = await runHtmlWith(
      '.card:contains(needle)',
      { mangaId: { attr: 'data-id' }, title: { selector: 'h2' } },
      body,
    );
    expect(errorCode(textResult.result)).toBe(RECIPE_ERROR_CODES.selectorLimit);

    const spans = Array.from(
      { length: RECIPE_LIMITS.selectorNodes + 50 },
      () => '<span></span>',
    ).join('');
    const mapBody = `<div class="card" data-id="one"><h2 class="title">Alpha</h2>${spans}</div>`;
    const mapResult = await runHtmlWith(
      '.card',
      {
        mangaId: { attr: 'data-id' },
        title: { selector: '.card:has(span)' },
      },
      mapBody,
    );
    expect(errorCode(mapResult.result)).toBe(RECIPE_ERROR_CODES.selectorLimit);
  });

  it('keeps v1 selector parsing frozen and v2 absent constructs byte-identical to v1', async () => {
    expect(parseSelector('h2:not(.draft)').ok).toBe(false);
    expect(parseSelector('a + b').ok).toBe(false);
    expect(parseSelector('div:contains(x)').ok).toBe(false);
    expect(parseSelector('div:has(a)').ok).toBe(false);

    const v1Html = loadJson('../examples/html-fixture.recipe.json');
    const v2Html = structuredClone(v1Html) as JsonObject;
    v2Html['schemaVersion'] = 2;
    const body = `<html><body>
      <section class="catalog">
        <article class="comic-card"><a class="card-link" data-id="fixture-one"><img class="cover" src="/covers/one.jpg" /><h2 class="card-title">One &amp; Only</h2></a></article>
        <article class="comic-card"><a class="card-link" data-id="fixture-two"><img class="cover" src="/covers/two.jpg" /><h2 class="card-title">Second &lt;Story&gt;</h2></a></article>
      </section>
    </body></html>`;
    const v1Stub = createStubRequest(singleResponse(body));
    const v2Stub = createStubRequest(singleResponse(body));
    const v1Result = await runRecipeOperation(
      v1Html,
      'search',
      { page: 1, limit: 20 },
      {
        request: v1Stub.request,
      },
    );
    const v2Result = await runRecipeOperation(
      v2Html,
      'search',
      { page: 1, limit: 20 },
      {
        request: v2Stub.request,
      },
    );
    if (!v1Result.ok || !v2Result.ok) throw new Error('expected both search operations to succeed');
    expect(JSON.stringify(v2Result.value)).toBe(JSON.stringify(v1Result.value));
  });
});
