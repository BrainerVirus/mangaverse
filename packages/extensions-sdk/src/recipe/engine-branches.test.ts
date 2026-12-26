import type { AppResult } from '@app/shared';
import { describe, expect, it } from 'vitest';

import { RECIPE_LIMITS } from './constants.js';
import {
  runRecipeOperation,
  runRecipeOperationPage,
  type RecipeOperationResultMap,
} from './engine.js';
import { RECIPE_ERROR_CODES } from './errors.js';
import { createStubRequest, singleResponse } from './__tests__/support.js';

type JsonObject = Record<string, unknown>;

function baseRecipe(
  operations: JsonObject,
  capabilities: string[],
  extra: JsonObject = {},
): JsonObject {
  return {
    schemaVersion: 1,
    id: 'branch-recipe',
    name: 'Branch fixture',
    version: '1.0.0',
    source: 'https://example.com',
    domains: ['api.example.com'],
    languages: ['en'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    capabilities,
    operations,
    ...extra,
  };
}

function searchOp(request: JsonObject, extra: JsonObject = {}): JsonObject {
  return {
    response: 'json',
    request: { method: 'GET', ...request },
    items: 'json.data[]',
    map: { mangaId: 'id', title: 'title' },
    ...extra,
  };
}

function v1Search(request: JsonObject = {}): JsonObject {
  return baseRecipe(
    {
      search: searchOp({
        url: 'https://api.example.com/search?q={query}',
        params: { query: { type: 'string', required: false, default: '' } },
        ...request,
      }),
    },
    ['search'],
  );
}

function detailOp(map: JsonObject, request: JsonObject = {}): JsonObject {
  return {
    response: 'json',
    request: {
      method: 'GET',
      url: 'https://api.example.com/detail/{mangaId}',
      params: { mangaId: { type: 'string' } },
      ...request,
    },
    items: 'json.data',
    map: { mangaId: 'id', title: 'title', ...map },
  };
}

function chaptersOp(map: JsonObject = {}, extra: JsonObject = {}): JsonObject {
  return {
    response: 'json',
    request: {
      method: 'GET',
      url: 'https://api.example.com/chapters/{mangaId}',
      params: { mangaId: { type: 'string' } },
    },
    items: 'json.data[]',
    map: { chapterId: 'id', title: 'title', index: 'index', ...map },
    ...extra,
  };
}

function pagesOp(map: JsonObject = {}, extra: JsonObject = {}): JsonObject {
  return {
    response: 'json',
    request: {
      method: 'GET',
      url: 'https://api.example.com/pages/{mangaId}/{chapterId}',
      params: { mangaId: { type: 'string' }, chapterId: { type: 'string' } },
    },
    items: 'json.data[]',
    map: { imageUrl: 'url', ...map },
    ...extra,
  };
}

async function run<K extends 'search' | 'detail' | 'chapters' | 'pages'>(
  recipe: unknown,
  operation: K,
  params: Readonly<Record<string, unknown>>,
  body: string,
  options: { readonly now?: () => number; readonly status?: number } = {},
): Promise<{
  readonly result: AppResult<RecipeOperationResultMap[K]>;
  readonly stub: ReturnType<typeof createStubRequest>;
}> {
  const stub = createStubRequest(singleResponse(body, options.status ?? 200));
  const result = await runRecipeOperation(recipe, operation, params, {
    request: stub.request,
    ...(options.now !== undefined ? { now: options.now } : {}),
  });
  return { result, stub };
}

function expectCode(result: { readonly ok: boolean }, code: string): void {
  expect(result.ok).toBe(false);
  if (!('error' in result) || result.ok) throw new Error('expected a failure');
  expect((result as { readonly error: { readonly code: string } }).error.code).toBe(code);
}

function codeOf(result: AppResult<unknown>): string {
  if (result.ok) throw new Error('expected a failure');
  return result.error.code;
}

function detailsOf(result: AppResult<unknown>): Readonly<Record<string, unknown>> | undefined {
  if (result.ok) throw new Error('expected a failure');
  return result.error.details;
}

const SEARCH_BODY = JSON.stringify({ data: [{ id: 'm1', title: 'T' }] });
const CHAPTER_BODY = JSON.stringify({
  data: [{ id: 'c1', title: 'One', index: 1 }],
});
const PAGE_BODY = JSON.stringify({ data: [{ url: 'https://api.example.com/1.png' }] });

describe('recipe engine parameter and request branches', () => {
  it('rejects malformed string, integer, and boolean params with field details', async () => {
    const stringRecipe = v1Search({
      url: 'https://api.example.com/search?q={query}',
      params: {
        query: { type: 'string', minLength: 2, maxLength: 4, enum: ['ab', 'abcd'] },
      },
    });
    for (const value of [7, 'a', 'abcde', 'zz']) {
      const r = await run(stringRecipe, 'search', { query: value }, SEARCH_BODY);
      expectCode(r.result, RECIPE_ERROR_CODES.paramsInvalid);
      expect(r.stub.calls).toHaveLength(0);
    }
    expect((await run(stringRecipe, 'search', { query: 'ab' }, SEARCH_BODY)).result.ok).toBe(true);

    const intRecipe = v1Search({
      url: 'https://api.example.com/search?q={query}',
      params: {
        query: { type: 'integer', min: 1, max: 10, enum: [1, 2, 3] },
      },
    });
    for (const value of [1.5, '1', 0, 11, 5]) {
      const r = await run(intRecipe, 'search', { query: value }, SEARCH_BODY);
      expectCode(r.result, RECIPE_ERROR_CODES.paramsInvalid);
    }
    expect((await run(intRecipe, 'search', { query: 2 }, SEARCH_BODY)).result.ok).toBe(true);

    const boolRecipe = v1Search({
      url: 'https://api.example.com/search?flag={flag}',
      params: { flag: { type: 'boolean', enum: [true] } },
    });
    expectCode(
      (await run(boolRecipe, 'search', { flag: false }, SEARCH_BODY)).result,
      RECIPE_ERROR_CODES.paramsInvalid,
    );
  });

  it('rejects an optional param with no value only when the URL needs it', async () => {
    const recipe = v1Search({
      url: 'https://api.example.com/search/{id}',
      params: { id: { type: 'string', required: false } },
    });
    const missing = await run(recipe, 'search', {}, SEARCH_BODY);
    expectCode(missing.result, RECIPE_ERROR_CODES.paramsMissing);
    expect(detailsOf(missing.result)?.param).toBe('id');
    expect(missing.stub.calls).toHaveLength(0);
  });

  it('rejects oversized, malformed, credentialed, ported, and non-https request URLs', async () => {
    const tooLong = v1Search({
      url: 'https://api.example.com/search?q={query}',
      params: { query: { type: 'string' } },
    });
    const long = await run(
      tooLong,
      'search',
      { query: 'x'.repeat(RECIPE_LIMITS.urlLength) },
      SEARCH_BODY,
    );
    expect(codeOf(long.result)).toBe(RECIPE_ERROR_CODES.requestInvalid);

    const invalid = baseRecipe({ search: searchOp({ url: 'https://', params: {} }) }, ['search']);
    expectCode(
      (await run(invalid, 'search', {}, SEARCH_BODY)).result,
      RECIPE_ERROR_CODES.requestInvalid,
    );

    const ported = baseRecipe(
      { search: searchOp({ url: 'https://api.example.com:8443/search', params: {} }) },
      ['search'],
    );
    expectCode(
      (await run(ported, 'search', {}, SEARCH_BODY)).result,
      RECIPE_ERROR_CODES.requestInvalid,
    );

    const credentialed = baseRecipe(
      { search: searchOp({ url: 'https://user:pass@api.example.com/search', params: {} }) },
      ['search'],
    );
    expectCode(
      (await run(credentialed, 'search', {}, SEARCH_BODY)).result,
      RECIPE_ERROR_CODES.requestInvalid,
    );
  });

  it('reports transport failure details and retryability', async () => {
    const stub = {
      request: async () => ({
        ok: false as const,
        error: {
          code: 'extensions.sdk.request.http_error',
          message: 'HTTP 429',
          retryable: true,
          details: { status: 429, retryAfterMs: 1_000 },
        },
      }),
    };
    const result = await runRecipeOperation(v1Search(), 'search', {}, { request: stub.request });
    expectCode(result, RECIPE_ERROR_CODES.transportFailed);
    if (result.ok) return;
    expect(result.error.retryable).toBe(true);
    expect(result.error.details).toMatchObject({ status: 429, retryAfterMs: 1_000 });
  });

  it('applies the cooperative time budget before, after, and during response mapping', async () => {
    const beforeRequest = await run(v1Search(), 'search', {}, SEARCH_BODY, {
      now: (() => {
        let call = 0;
        return () => (call++ === 0 ? 0 : 10_000);
      })(),
    });
    expectCode(beforeRequest.result, RECIPE_ERROR_CODES.timeLimit);
    expect(beforeRequest.stub.calls).toHaveLength(0);

    // Network wait inside deps.request is excluded from the synchronous CPU budget;
    // advancing the clock after requestExcludingBudget resumes still trips timeLimit.
    const afterRequest = await run(v1Search(), 'search', {}, SEARCH_BODY, {
      now: (() => {
        let call = 0;
        return () => (call++ < 4 ? 0 : 10_000);
      })(),
    });
    expectCode(afterRequest.result, RECIPE_ERROR_CODES.timeLimit);
    expect(afterRequest.stub.calls).toHaveLength(1);

    const afterParse = await run(v1Search(), 'search', {}, SEARCH_BODY, {
      now: (() => {
        let call = 0;
        return () => (call++ < 5 ? 0 : 10_000);
      })(),
    });
    expectCode(afterParse.result, RECIPE_ERROR_CODES.timeLimit);

    const duringSearch = await run(v1Search(), 'search', {}, SEARCH_BODY, {
      now: (() => {
        let call = 0;
        return () => (call++ < 6 ? 0 : 10_000);
      })(),
    });
    expectCode(duringSearch.result, RECIPE_ERROR_CODES.timeLimit);

    const chapters = baseRecipe({ chapters: chaptersOp() }, ['chapters']);
    const duringChapters = await run(chapters, 'chapters', { mangaId: 'm1' }, CHAPTER_BODY, {
      now: (() => {
        let call = 0;
        return () => (call++ < 6 ? 0 : 10_000);
      })(),
    });
    expectCode(duringChapters.result, RECIPE_ERROR_CODES.timeLimit);

    const pages = baseRecipe({ pages: pagesOp() }, ['pages']);
    const duringPages = await run(pages, 'pages', { mangaId: 'm1', chapterId: 'c1' }, PAGE_BODY, {
      now: (() => {
        let call = 0;
        return () => (call++ < 6 ? 0 : 10_000);
      })(),
    });
    expectCode(duringPages.result, RECIPE_ERROR_CODES.timeLimit);
  });
});

describe('recipe engine JSON mapping branches', () => {
  it('maps detail fields, locale titles, tags, ratings, and optional cover/description', async () => {
    const detail = baseRecipe(
      {
        detail: detailOp({
          description: 'description',
          coverUrl: 'cover',
          contentRating: 'rating',
          tags: 'tags',
        }),
      },
      ['detail'],
    );
    const rich = JSON.stringify({
      data: {
        id: 'm1',
        title: { en: 'English', fr: 'French' },
        description: 'Desc',
        cover: 'https://api.example.com/cover.png',
        rating: 'pornographic',
        tags: [['Action', 'Action'], { en: 'Drama' }, '  ', 5],
      },
    });
    const ok = await run(detail, 'detail', { mangaId: 'm1' }, rich);
    expect(ok.result.ok).toBe(true);
    if (!ok.result.ok) throw new Error('expected detail success');
    expect(ok.result.value).toMatchObject({
      providerMangaId: 'm1',
      titles: [{ value: 'English' }],
      description: 'Desc',
      coverUrl: 'https://api.example.com/cover.png',
      contentRating: 'explicit',
      tags: [
        { id: 'action', label: 'Action' },
        { id: 'drama', label: 'Drama' },
        { id: '5', label: '5' },
      ],
    });

    const fallbackLanguage = JSON.stringify({ data: { id: 'm1', title: { fr: 'French' } } });
    const localized = await run(detail, 'detail', { mangaId: 'm1' }, fallbackLanguage);
    expect(localized.result.ok).toBe(true);
    if (!localized.result.ok) throw new Error('expected localized detail');
    expect(localized.result.value).toMatchObject({ titles: [{ value: 'French' }] });

    for (const rating of ['safe', 'suggestive', 'mature', 'erotica', 'explicit', 'weird']) {
      const body = JSON.stringify({ data: { id: 'm1', title: 'T', rating } });
      const r = await run(detail, 'detail', { mangaId: 'm1' }, body);
      expect(r.result.ok).toBe(true);
      if (!r.result.ok) throw new Error('expected rating success');
      expect(r.result.value.contentRating).toBe(
        rating === 'erotica' || rating === 'explicit'
          ? 'explicit'
          : rating === 'weird'
            ? 'unknown'
            : rating,
      );
    }
  });

  it('rejects detail selections with zero or multiple items', async () => {
    const detail = baseRecipe({ detail: { ...detailOp({}, {}), items: 'json.data[]' } }, [
      'detail',
    ]);
    expect(
      codeOf((await run(detail, 'detail', { mangaId: 'm1' }, JSON.stringify({ data: [] }))).result),
    ).toBe(RECIPE_ERROR_CODES.parseMissing);
    expectCode(
      (
        await run(
          detail,
          'detail',
          { mangaId: 'm1' },
          JSON.stringify({
            data: [
              { id: 'a', title: 'A' },
              { id: 'b', title: 'B' },
            ],
          }),
        )
      ).result,
      RECIPE_ERROR_CODES.parseAmbiguous,
    );
  });

  it('rejects invalid, credentialed, ported, and undeclared cover URLs and oversized optional fields', async () => {
    const detail = baseRecipe(
      { detail: detailOp({ description: 'description', coverUrl: 'cover', tags: 'tags' }) },
      ['detail'],
    );
    for (const [cover, code] of [
      ['not a url', RECIPE_ERROR_CODES.parseInvalid],
      ['ftp://api.example.com/a.png', RECIPE_ERROR_CODES.parseInvalid],
      ['https://user:pass@api.example.com/a.png', RECIPE_ERROR_CODES.parseInvalid],
      ['https://api.example.com:8443/a.png', RECIPE_ERROR_CODES.parseInvalid],
      ['https://evil.example/a.png', RECIPE_ERROR_CODES.domainUndeclared],
    ] as const) {
      const body = JSON.stringify({ data: { id: 'm1', title: 'T', cover } });
      const r = await run(detail, 'detail', { mangaId: 'm1' }, body);
      expect(codeOf(r.result)).toBe(code);
    }
    const longDescription = JSON.stringify({
      data: { id: 'm1', title: 'T', description: 'x'.repeat(RECIPE_LIMITS.stringLength + 1) },
    });
    expectCode(
      (await run(detail, 'detail', { mangaId: 'm1' }, longDescription)).result,
      RECIPE_ERROR_CODES.stringLimit,
    );
    const longTag = JSON.stringify({
      data: { id: 'm1', title: 'T', tags: ['x'.repeat(RECIPE_LIMITS.stringLength + 1)] },
    });
    expectCode(
      (await run(detail, 'detail', { mangaId: 'm1' }, longTag)).result,
      RECIPE_ERROR_CODES.stringLimit,
    );
  });

  it('rejects ambiguous scalar selections, overflowing paths, and missing template context', async () => {
    const ambiguous = baseRecipe({ detail: detailOp({ title: 'aliases[]' }) }, ['detail']);
    const ambiguousBody = JSON.stringify({ data: { id: 'm1', title: 'T', aliases: ['A', 'B'] } });
    expectCode(
      (await run(ambiguous, 'detail', { mangaId: 'm1' }, ambiguousBody)).result,
      RECIPE_ERROR_CODES.parseAmbiguous,
    );

    const overflow = baseRecipe({ detail: detailOp({ tags: 'big[]' }) }, ['detail']);
    const overflowBody = JSON.stringify({
      data: {
        id: 'm1',
        title: 'T',
        big: Array.from({ length: RECIPE_LIMITS.items * 4 + 1 }, () => 'x'),
      },
    });
    expectCode(
      (await run(overflow, 'detail', { mangaId: 'm1' }, overflowBody)).result,
      RECIPE_ERROR_CODES.itemLimit,
    );

    const templated = baseRecipe(
      {
        detail: {
          ...detailOp({ title: { template: '{base}/x' } }),
          context: { base: 'json.base' },
        },
      },
      ['detail'],
    );
    const missingBase = await run(
      templated,
      'detail',
      { mangaId: 'm1' },
      JSON.stringify({ data: { id: 'm1', title: 'T' } }),
    );
    expectCode(missingBase.result, RECIPE_ERROR_CODES.parseMissing);

    const numericTemplate = baseRecipe(
      {
        detail: {
          ...detailOp({ title: { template: 'n-{count}' } }),
          context: { count: 'json.count' },
        },
      },
      ['detail'],
    );
    const numeric = await run(
      numericTemplate,
      'detail',
      { mangaId: 'm1' },
      JSON.stringify({ data: { id: 'm1', title: 'T' }, count: 42 }),
    );
    expect(numeric.result.ok).toBe(true);
    if (!numeric.result.ok) throw new Error('expected numeric template detail');
    expect(numeric.result.value.titles).toEqual([{ value: 'n-42' }]);
  });

  it('normalizes chapter defaults, release ids, aliases, sorting, and limits', async () => {
    const chapters = baseRecipe(
      {
        chapters: chaptersOp(
          { releaseId: 'release', language: 'language', publishedAt: 'published' },
          {
            request: {
              method: 'GET',
              url: 'https://api.example.com/chapters?m={mangaId}',
              params: { mangaId: { type: 'string' } },
            },
          },
        ),
      },
      ['chapters'],
    );
    const body = JSON.stringify({
      data: [
        {
          id: 'raw-b',
          title: 'B',
          index: '2',
          release: ' rel-b ',
          language: 'en',
          published: '2026-01-01',
        },
        { id: 'raw-a', title: 'A', index: 'nope', release: '' },
        { id: 'raw-b', title: 'B duplicate', index: 2, release: 'rel-b' },
        { id: 'raw-c', title: 'C', index: 1, release: 123 },
      ],
    });
    const result = await run(chapters, 'chapters', { mangaId: 'm1' }, body);
    expect(result.result.ok).toBe(true);
    if (!result.result.ok) return;
    const value = result.result.value as unknown as readonly Record<string, unknown>[];
    expect(value.map((c) => c['title'])).toEqual(['C', 'A', 'B']);
    expect(value[0]?.['releaseId']).toBe('123');
    expect(value[1]?.['releaseId']).toBeUndefined();
    expect(value[1]?.['index']).toBe(2);
    expect(value[2]?.['releaseId']).toBe('rel-b');
    expect(value[2]?.['language']).toBe('en');
    expect(value[2]?.['publishedAt']).toBe('2026-01-01');

    const longRelease = baseRecipe({ chapters: chaptersOp({ releaseId: 'release' }) }, [
      'chapters',
    ]);
    expectCode(
      (
        await run(
          longRelease,
          'chapters',
          { mangaId: 'm1' },
          JSON.stringify({
            data: [
              {
                id: 'c',
                title: 'T',
                index: 1,
                release: 'r'.repeat(RECIPE_LIMITS.releaseIdLength + 1),
              },
            ],
          }),
        )
      ).result,
      RECIPE_ERROR_CODES.stringLimit,
    );
  });

  it('rejects pages with a missing or invalid image URL', async () => {
    const pages = baseRecipe({ pages: pagesOp() }, ['pages']);
    expect(
      codeOf(
        (
          await run(
            pages,
            'pages',
            { mangaId: 'm1', chapterId: 'c1' },
            JSON.stringify({ data: [{}] }),
          )
        ).result,
      ),
    ).toBe(RECIPE_ERROR_CODES.parseMissing);
    expectCode(
      (
        await run(
          pages,
          'pages',
          { mangaId: 'm1', chapterId: 'c1' },
          JSON.stringify({ data: [{ url: 'javascript:alert(1)' }] }),
        )
      ).result,
      RECIPE_ERROR_CODES.parseInvalid,
    );
  });

  it('reports too many selected items from a JSON path overflow', async () => {
    const recipe = v1Search();
    const rows = Array.from({ length: RECIPE_LIMITS.items * 4 + 1 }, (_, i) => ({
      id: `m${i}`,
      title: `T${i}`,
    }));
    const r = await run(recipe, 'search', {}, JSON.stringify({ data: rows }));
    expect(codeOf(r.result)).toBe(RECIPE_ERROR_CODES.itemLimit);
  });

  it('computes hasMore across total, offset, and cursor edge cases', async () => {
    const offset = baseRecipe(
      {
        search: searchOp(
          {
            url: 'https://api.example.com/search?page={page}&limit={limit}&offset={offset}',
            params: {
              page: { type: 'integer', min: 1, default: 1 },
              limit: { type: 'integer', min: 1, max: 100, default: 20 },
              offset: { type: 'integer', min: 0, default: 0 },
            },
          },
          {
            pagination: {
              mode: 'offset',
              pageParam: 'page',
              limitParam: 'limit',
              offsetParam: 'offset',
            },
          },
        ),
      },
      ['search'],
    );
    const one = await run(
      offset,
      'search',
      { page: 2, limit: 1 },
      JSON.stringify({ data: [{ id: 'm1', title: 'T' }] }),
    );
    expect(one.result.ok).toBe(true);
    if (!one.result.ok) throw new Error('expected offset page');
    expect(one.result.value.hasMore).toBe(true);
    const short = await run(
      offset,
      'search',
      { page: 2, limit: 5 },
      JSON.stringify({ data: [{ id: 'm1', title: 'T' }] }),
    );
    expect(short.result.ok).toBe(true);
    if (!short.result.ok) throw new Error('expected short offset page');
    expect(short.result.value.hasMore).toBe(false);

    const pageFallback = baseRecipe(
      {
        search: searchOp(
          {
            url: 'https://api.example.com/search?page={page}',
            params: { page: { type: 'integer', min: 1, default: 1 } },
          },
          { pagination: { mode: 'page', pageParam: 'page', totalPath: 'json.total' } },
        ),
      },
      ['search'],
    );
    const noTotal = await run(pageFallback, 'search', { page: 1 }, SEARCH_BODY);
    expect(noTotal.result.ok).toBe(true);
    if (!noTotal.result.ok) throw new Error('expected no-total page');
    expect(noTotal.result.value.hasMore).toBe(true);
    const stringTotal = JSON.stringify({ total: 'many', data: [{ id: 'm1', title: 'T' }] });
    const badTotal = await run(pageFallback, 'search', { page: 1 }, stringTotal);
    expect(badTotal.result.ok).toBe(true);
    if (!badTotal.result.ok) throw new Error('expected string-total page');
    expect(badTotal.result.value.hasMore).toBe(true);

    const ambiguousTotal = baseRecipe(
      {
        search: searchOp(
          {
            url: 'https://api.example.com/search?page={page}',
            params: { page: { type: 'integer', min: 1, default: 1 } },
          },
          { pagination: { mode: 'page', pageParam: 'page', totalPath: 'json.data[].total' } },
        ),
      },
      ['search'],
    );
    expectCode(
      (
        await run(
          ambiguousTotal,
          'search',
          { page: 1 },
          JSON.stringify({
            data: [
              { id: 'a', title: 'A', total: 1 },
              { id: 'b', title: 'B', total: 2 },
            ],
          }),
        )
      ).result,
      RECIPE_ERROR_CODES.parseAmbiguous,
    );

    const cursor = v1Search({
      url: 'https://api.example.com/search?cursor={cursor}',
      params: { cursor: { type: 'string', required: false, default: '' } },
    });
    (cursor['operations'] as JsonObject)['search'] = searchOp(
      {
        url: 'https://api.example.com/search?cursor={cursor}',
        params: { cursor: { type: 'string', required: false, default: '' } },
      },
      {
        pagination: { mode: 'cursor', cursorParam: 'cursor', nextPagePath: 'json.missing[].next' },
      },
    );
    const badCursor = await run(
      cursor,
      'search',
      {},
      JSON.stringify({ data: [], missing: [{ next: 'a' }, { next: 'b' }] }),
    );
    expectCode(badCursor.result, RECIPE_ERROR_CODES.parseAmbiguous);
  });
});

describe('recipe engine HTML branches', () => {
  function htmlRecipe(
    map: JsonObject,
    extra: JsonObject = {},
    capabilities = ['search'],
  ): JsonObject {
    const op = {
      response: 'html',
      request: {
        method: 'GET',
        url: 'https://api.example.com/search?q={query}',
        params: { query: { type: 'string', required: false, default: '' } },
      },
      items: '.card',
      map,
      ...extra,
    };
    return baseRecipe({ search: op }, capabilities);
  }

  it('maps HTML search fields including attrs, transforms, and hasMore errors', async () => {
    const recipe = htmlRecipe({
      mangaId: { selector: '.id', attr: 'data-id' },
      title: { selector: '.title', transform: 'strip-html' },
      coverUrl: { selector: 'img', attr: 'src' },
    });
    const body = `<div class="card"><span class="id" data-id="m1"></span><h2 class="title"><b>One</b> &amp; Two</h2><img src="https://api.example.com/1.png"></div>`;
    const ok = await run(recipe, 'search', {}, body);
    expect(ok.result.ok).toBe(true);
    if (!ok.result.ok) throw new Error('expected HTML search success');
    expect(ok.result.value).toEqual({
      items: [
        { providerMangaId: 'm1', title: 'One & Two', coverUrl: 'https://api.example.com/1.png' },
      ],
    });

    const missingAttr = htmlRecipe({
      mangaId: { selector: '.id', attr: 'data-id' },
      title: { selector: '.title' },
    });
    const missing = await run(
      missingAttr,
      'search',
      {},
      `<div class="card"><span class="id"></span><h2 class="title">One</h2></div>`,
    );
    expectCode(missing.result, RECIPE_ERROR_CODES.parseMissing);
  });

  it('handles HTML detail zero/multiple selection and HTML pages/chapters mapping', async () => {
    const detail = baseRecipe(
      {
        detail: {
          response: 'html',
          request: {
            method: 'GET',
            url: 'https://api.example.com/detail/{mangaId}',
            params: { mangaId: { type: 'string' } },
          },
          items: '.detail',
          map: {
            mangaId: { selector: '.id', attr: 'data-id' },
            title: { selector: '.title' },
            description: { selector: '.description' },
          },
        },
      },
      ['detail'],
    );
    expectCode(
      (await run(detail, 'detail', { mangaId: 'm1' }, '<div></div>')).result,
      RECIPE_ERROR_CODES.parseMissing,
    );
    expectCode(
      (
        await run(
          detail,
          'detail',
          { mangaId: 'm1' },
          '<div class="detail"></div><div class="detail"></div>',
        )
      ).result,
      RECIPE_ERROR_CODES.parseAmbiguous,
    );
    const detailOk = await run(
      detail,
      'detail',
      { mangaId: 'm1' },
      '<div class="detail"><span class="id" data-id="m1"></span><h1 class="title">Title</h1><p class="description">Desc</p></div>',
    );
    expect(detailOk.result.ok).toBe(true);

    const pages = baseRecipe(
      {
        pages: {
          response: 'html',
          request: {
            method: 'GET',
            url: 'https://api.example.com/pages/{mangaId}/{chapterId}',
            params: { mangaId: { type: 'string' }, chapterId: { type: 'string' } },
          },
          items: '.page',
          map: { imageUrl: { selector: 'img', attr: 'src' } },
        },
      },
      ['pages'],
    );
    const pagesOk = await run(
      pages,
      'pages',
      { mangaId: 'm1', chapterId: 'c1' },
      '<div class="page"><img src="https://api.example.com/1.png"></div>',
    );
    expect(pagesOk.result.ok).toBe(true);
    if (!pagesOk.result.ok) throw new Error('expected HTML pages success');
    expect(pagesOk.result.value).toEqual([{ index: 0, imageUrl: 'https://api.example.com/1.png' }]);

    const chapters = baseRecipe(
      {
        chapters: {
          response: 'html',
          request: {
            method: 'GET',
            url: 'https://api.example.com/chapters/{mangaId}',
            params: { mangaId: { type: 'string' } },
          },
          items: '.row',
          map: {
            chapterId: { selector: '.link', attr: 'data-id' },
            title: { selector: '.title' },
            index: { selector: '.num' },
          },
        },
      },
      ['chapters'],
    );
    const chaptersOk = await run(
      chapters,
      'chapters',
      { mangaId: 'm1' },
      '<div class="row"><a class="link" data-id="c1"></a><span class="title">One</span><span class="num">1</span></div>',
    );
    expect(chaptersOk.result.ok).toBe(true);
    if (!chaptersOk.result.ok) throw new Error('expected HTML chapters success');
    expect(chaptersOk.result.value).toEqual([{ id: 'c1', title: 'One', index: 1, language: 'en' }]);
    expectCode(
      (
        await run(
          chapters,
          'chapters',
          { mangaId: 'm1' },
          '<div class="row"><span class="title">One</span><span class="num">1</span></div>',
        )
      ).result,
      RECIPE_ERROR_CODES.parseMissing,
    );

    const huge = await run(
      htmlRecipe(
        { mangaId: { selector: '.id', attr: 'data-id' }, title: { selector: '.title' } },
        { items: '.card' },
      ),
      'search',
      {},
      Array.from({ length: RECIPE_LIMITS.items + 1 }, () => '<div class="card"></div>').join(''),
    );
    expectCode(huge.result, RECIPE_ERROR_CODES.itemLimit);
  });

  it('checks the cooperative time budget in HTML operations and loops', async () => {
    const recipe = baseRecipe(
      {
        search: {
          response: 'html',
          request: { method: 'GET', url: 'https://api.example.com/search', params: {} },
          items: '.card',
          map: {
            mangaId: { selector: '.id', attr: 'data-id' },
            title: { selector: '.title' },
          },
        },
      },
      ['search'],
    );
    const body =
      '<div class="card"><span class="id" data-id="m1"></span><span class="title">T</span></div>';
    const afterParse = await run(recipe, 'search', {}, body, {
      now: (() => {
        let call = 0;
        return () => (call++ < 5 ? 0 : 10_000);
      })(),
    });
    expect(codeOf(afterParse.result)).toBe(RECIPE_ERROR_CODES.timeLimit);
    const duringLoop = await run(recipe, 'search', {}, body, {
      now: (() => {
        let call = 0;
        return () => (call++ < 6 ? 0 : 10_000);
      })(),
    });
    expectCode(duringLoop.result, RECIPE_ERROR_CODES.timeLimit);
  });
});

describe('recipe engine v2 operations and feed branches', () => {
  function v2Search(extra: JsonObject = {}, opExtra: JsonObject = {}): JsonObject {
    return {
      schemaVersion: 2,
      id: 'v2-branch',
      name: 'V2 branch',
      version: '2.0.0',
      source: 'https://example.com',
      domains: ['api.example.com'],
      languages: ['en', 'es'],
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
          items: 'json.data[]',
          map: { mangaId: 'id', title: 'title' },
          ...opExtra,
        },
      },
      ...extra,
    };
  }

  function v2Feed(
    response: 'json' | 'html',
    pagination: JsonObject | undefined,
    map: JsonObject,
    extraOp: JsonObject = {},
  ): JsonObject {
    const items = response === 'json' ? 'json.data[]' : '.row';
    return {
      schemaVersion: 2,
      id: 'v2-feed-branch',
      name: 'V2 feed branch',
      version: '2.0.0',
      source: 'https://example.com',
      domains: ['api.example.com'],
      languages: ['en', 'es'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      capabilities: ['chapters'],
      operations: {
        chapters: {
          response,
          request: {
            method: 'GET',
            url: 'https://api.example.com/chapters?page={page}&limit={limit}',
            params: {
              page: { type: 'integer', min: 1, default: 1 },
              limit: { type: 'integer', min: 1, max: 100, default: 2 },
            },
          },
          ...(pagination !== undefined ? { pagination } : {}),
          items,
          map,
          ...extraOp,
        },
      },
    };
  }

  it('returns typed failures for v2 unsupported operations, transport, and response limits', async () => {
    const recipe = v2Search();
    expectCode(
      (await run(recipe, 'detail', { mangaId: 'm1' }, SEARCH_BODY)).result,
      RECIPE_ERROR_CODES.operationUnsupported,
    );
    const transportStub = {
      request: async () => ({
        ok: false as const,
        error: { code: 'extensions.sdk.request.http_error', message: 'HTTP 500' },
      }),
    };
    const failed = await runRecipeOperation(
      recipe,
      'search',
      {},
      { request: transportStub.request },
    );
    expectCode(failed, RECIPE_ERROR_CODES.transportFailed);
    // v2 single operation takes the same transport error path.
    expect(failed.ok).toBe(false);

    const huge = await runRecipeOperation(
      recipe,
      'search',
      {},
      {
        request: createStubRequest(singleResponse('x'.repeat(RECIPE_LIMITS.responseBytes + 1)))
          .request,
      },
    );
    expectCode(huge, RECIPE_ERROR_CODES.responseLimit);

    const missingChapters = await runRecipeOperationPage(
      recipe,
      'chapters',
      {},
      {
        request: createStubRequest(singleResponse('{}')).request,
      },
    );
    expectCode(missingChapters, RECIPE_ERROR_CODES.operationUnsupported);
    const missingChaptersArray = await runRecipeOperation(
      recipe,
      'chapters',
      {},
      {
        request: createStubRequest(singleResponse('{}')).request,
      },
    );
    expectCode(missingChaptersArray, RECIPE_ERROR_CODES.operationUnsupported);
  });

  it('wraps v1 chapter arrays as a complete feed through the page entry point', async () => {
    const v1 = baseRecipe({ chapters: chaptersOp() }, ['chapters']);
    const stub = createStubRequest(singleResponse(CHAPTER_BODY));
    const page = await runRecipeOperationPage(
      v1,
      'chapters',
      { mangaId: 'm1' },
      { request: stub.request },
    );
    expect(page.ok).toBe(true);
    if (!page.ok) throw new Error('expected v1 page wrapper');
    expect(page.value).toMatchObject({
      complete: true,
      items: [{ id: 'c1', title: 'One', index: 1 }],
    });
    const search = await runRecipeOperationPage(
      v1Search(),
      'search',
      {},
      { request: stub.request },
    );
    expect(search.ok).toBe(true);
  });

  it('enforces v2 language selection before feed I/O and validates the language plan bounds', async () => {
    const feed = v2Feed('json', undefined, {
      chapterId: 'id',
      title: 'title',
      index: 'index',
    });
    (feed['operations'] as JsonObject)['chapters'] = {
      ...((feed['operations'] as JsonObject)['chapters'] as JsonObject),
      language: { mode: 'one', queryParam: 'language' },
    };
    const stub = createStubRequest(singleResponse(CHAPTER_BODY));
    const unsupported = await runRecipeOperationPage(
      feed,
      'chapters',
      {},
      {
        request: stub.request,
        contentSelection: { kind: 'all' },
      },
    );
    expectCode(unsupported, RECIPE_ERROR_CODES.languageUnsupported);
    expect(stub.calls).toHaveLength(0);

    const tooManyLanguages = v2Search(
      {},
      { language: { mode: 'repeated', queryParam: 'language' } },
    );
    const tooMany = await runRecipeOperation(
      tooManyLanguages,
      'search',
      {},
      {
        request: createStubRequest(singleResponse(SEARCH_BODY)).request,
        contentSelection: {
          kind: 'only',
          tags: Array.from({ length: RECIPE_LIMITS.languageValues + 1 }, (_, i) => `en-${i}`),
        },
      },
    );
    expectCode(tooMany, RECIPE_ERROR_CODES.languageUnsupported);

    const emptySelection = await runRecipeOperation(
      v2Search({}, { language: { mode: 'repeated', queryParam: 'language' } }),
      'search',
      {},
      {
        request: createStubRequest(singleResponse(SEARCH_BODY)).request,
        contentSelection: { kind: 'only', tags: [] },
      },
    );
    expectCode(emptySelection, RECIPE_ERROR_CODES.languageUnsupported);
  });

  it('rejects a language parameter that would overflow the request URL bound', async () => {
    const query = 'x'.repeat(2_005);
    const recipe = {
      schemaVersion: 2,
      id: 'v2-url-limit',
      name: 'V2 URL limit',
      version: '2.0.0',
      source: 'https://example.com',
      domains: ['api.example.com'],
      languages: ['en'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      capabilities: ['search'],
      operations: {
        search: {
          response: 'json',
          request: {
            method: 'GET',
            url: 'https://api.example.com/search?q={query}',
            params: { query: { type: 'string', required: false, default: query } },
          },
          language: { mode: 'one', queryParam: 'language' },
          items: 'json.data[]',
          map: { mangaId: 'id', title: 'title' },
        },
      },
    };
    const stub = createStubRequest(singleResponse(SEARCH_BODY));
    const result = await runRecipeOperation(
      recipe,
      'search',
      {},
      {
        request: stub.request,
        contentSelection: { kind: 'only', tags: ['en'] },
      },
    );
    expectCode(result, RECIPE_ERROR_CODES.requestInvalid);
    expect(stub.calls).toHaveLength(0);
  });

  it('rejects malformed chapter feed JSON, mapping errors, and ambiguous hasMore paths', async () => {
    const map = { chapterId: 'id', title: 'title', index: 'index' };
    const feed = v2Feed('json', undefined, map);
    const stub = createStubRequest(singleResponse('{bad'));
    const badJson = await runRecipeOperationPage(feed, 'chapters', {}, { request: stub.request });
    expect(codeOf(badJson)).toBe(RECIPE_ERROR_CODES.parseInvalid);

    const missingTitle = await runRecipeOperationPage(
      feed,
      'chapters',
      {},
      {
        request: createStubRequest(
          singleResponse(JSON.stringify({ data: [{ id: 'c1', index: 1 }] })),
        ).request,
      },
    );
    expectCode(missingTitle, RECIPE_ERROR_CODES.parseMissing);

    const ambiguous = v2Feed(
      'json',
      { mode: 'page', pageParam: 'page', limitParam: 'limit', totalPath: 'json.data[].total' },
      map,
    );
    const ambiguousResult = await runRecipeOperationPage(
      ambiguous,
      'chapters',
      {},
      {
        request: createStubRequest(
          singleResponse(
            JSON.stringify({
              data: [
                { id: 'c1', title: 'One', index: 1, total: 2 },
                { id: 'c2', title: 'Two', index: 2, total: 2 },
              ],
            }),
          ),
        ).request,
      },
    );
    expectCode(ambiguousResult, RECIPE_ERROR_CODES.parseAmbiguous);
  });

  it('maps HTML chapter feeds across pages and stops at the page budget', async () => {
    const feed = v2Feed(
      'html',
      { mode: 'page', pageParam: 'page', limitParam: 'limit' },
      {
        chapterId: { selector: '.id', attr: 'data-id' },
        title: { selector: '.title' },
        index: { selector: '.num' },
      },
    );
    (feed['operations'] as JsonObject)['chapters'] = {
      ...((feed['operations'] as JsonObject)['chapters'] as JsonObject),
      request: {
        method: 'GET',
        url: 'https://api.example.com/chapters?page={page}&limit={limit}',
        params: {
          page: { type: 'integer', min: 1, default: 1 },
          limit: { type: 'integer', min: 1, max: 100, default: 1 },
        },
      },
    };
    const stub = createStubRequest((url) => {
      const page = Number(new URL(url).searchParams.get('page') ?? '1');
      return {
        body: `<div class="row"><span class="id" data-id="c${page}"></span><span class="title">Ch ${page}</span><span class="num">${page}</span></div>`,
      };
    });
    const result = await runRecipeOperationPage(feed, 'chapters', {}, { request: stub.request });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const value = result.value as {
      complete: boolean;
      reason?: string;
      next?: string;
      items: unknown[];
    };
    expect(value.complete).toBe(false);
    expect(value.reason).toBe('page-limit');
    expect(value.next).toBeDefined();
    expect(value.items).toHaveLength(RECIPE_LIMITS.chapterPages);
    expect(stub.calls).toHaveLength(RECIPE_LIMITS.chapterPages);
  });

  it('keeps the rows when a later feed page is cancelled by the transport', async () => {
    const feed = v2Feed(
      'json',
      { mode: 'page', pageParam: 'page', limitParam: 'limit' },
      { chapterId: 'id', title: 'title', index: 'index' },
    );
    let calls = 0;
    const stub = {
      request: async (_input: { readonly url: string }) => {
        calls += 1;
        if (calls === 1) {
          return {
            ok: true as const,
            value: {
              status: 200,
              headers: {},
              bodyText: JSON.stringify({
                total: 5,
                data: [
                  { id: 'c1', title: 'One', index: 1 },
                  { id: 'c2', title: 'Two', index: 2 },
                ],
              }),
            },
          };
        }
        return {
          ok: false as const,
          error: { code: RECIPE_ERROR_CODES.rpcCancelled, message: 'cancelled' },
        };
      },
    };
    const result = await runRecipeOperationPage(feed, 'chapters', {}, { request: stub.request });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toMatchObject({
      complete: false,
      reason: 'cancelled',
      items: [
        { id: 'c1', title: 'One', index: 1 },
        { id: 'c2', title: 'Two', index: 2 },
      ],
    });
    expect(calls).toBe(2);
  });

  it('reports a typed failure when the first feed page fails and caps rows at the row limit', async () => {
    const feed = v2Feed(
      'json',
      { mode: 'page', pageParam: 'page', limitParam: 'limit' },
      { chapterId: 'id', title: 'title', index: 'index' },
    );
    const failed = await runRecipeOperationPage(
      feed,
      'chapters',
      {},
      {
        request: createStubRequest(singleResponse('', 500)).request,
      },
    );
    expectCode(failed, RECIPE_ERROR_CODES.transportFailed);

    const rowFeed = v2Feed(
      'json',
      { mode: 'page', pageParam: 'page', limitParam: 'limit' },
      { chapterId: 'id', title: 'title', index: 'index', releaseId: 'id' },
    );
    (rowFeed['operations'] as JsonObject)['chapters'] = {
      ...((rowFeed['operations'] as JsonObject)['chapters'] as JsonObject),
      request: {
        method: 'GET',
        url: 'https://api.example.com/chapters?page={page}&limit={limit}',
        params: {
          page: { type: 'integer', min: 1, default: 1 },
          limit: { type: 'integer', min: 1, max: 100, default: 100 },
        },
      },
      map: {
        chapterId: 'id',
        title: 'title',
        index: 'index',
        releaseId: 'id',
      },
    };
    const rows = Array.from({ length: 150 }, (_, i) => ({
      id: `c${i}`,
      title: `T${i}`,
      index: i + 1,
    }));
    let page = 0;
    const rowStub = createStubRequest((url) => {
      page = Number(new URL(url).searchParams.get('page') ?? '1');
      return {
        body: JSON.stringify({
          total: 10_000,
          data: rows.map((row) => ({ ...row, id: `p${page}-${row.id}` })),
        }),
      };
    });
    const rowResult = await runRecipeOperationPage(
      rowFeed,
      'chapters',
      {},
      {
        request: rowStub.request,
      },
    );
    expect(rowResult.ok).toBe(true);
    if (!rowResult.ok) return;
    expect(rowResult.value).toMatchObject({ complete: false, reason: 'row-limit' });
    expect(page).toBeLessThan(RECIPE_LIMITS.chapterPages);
  });

  it('stops an HTML v2 single operation on the cooperative budget', async () => {
    const htmlV2 = {
      schemaVersion: 2,
      id: 'v2-html-budget',
      name: 'V2 HTML budget',
      version: '2.0.0',
      source: 'https://example.com',
      domains: ['api.example.com'],
      languages: ['en'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      capabilities: ['search'],
      operations: {
        search: {
          response: 'html',
          request: { method: 'GET', url: 'https://api.example.com/search', params: {} },
          items: '.card',
          map: { mangaId: { selector: '.id', attr: 'data-id' }, title: { selector: '.title' } },
        },
      },
    };
    const stub = createStubRequest(
      singleResponse(
        '<div class="card"><span class="id" data-id="m1"></span><span class="title">T</span></div>',
      ),
    );
    const result = await runRecipeOperation(
      htmlV2,
      'search',
      {},
      {
        request: stub.request,
        now: (() => {
          let call = 0;
          return () => (call++ < 5 ? 0 : 10_000);
        })(),
      },
    );
    expect(codeOf(result)).toBe(RECIPE_ERROR_CODES.timeLimit);
  });
});
