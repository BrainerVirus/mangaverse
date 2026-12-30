import type { AppResult } from '@app/shared';
import { describe, expect, it } from 'vitest';

import { RECIPE_ERROR_CODES } from './errors.js';
import { runRecipeOperation, runRecipeOperationPage } from './engine.js';
import { validateRecipeRequestIntent } from './plan.js';
import { validateRecipeDocument } from './schema.js';
import { createStubRequest, loadJson, loadText } from './__tests__/support.js';
import { createRecipeRpcJobMessage, parseRecipeRpcMessage } from './rpc.js';

type JsonObject = Record<string, unknown>;

function browseRecipe(): JsonObject {
  return loadJson('../fixtures/browse/recipe.json') as JsonObject;
}

function operationOf(recipe: JsonObject, name: string): JsonObject {
  return (recipe['operations'] as JsonObject)[name] as JsonObject;
}

function invalidPath(recipe: unknown): string {
  const result = validateRecipeDocument(recipe);
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected an invalid recipe');
  expect(result.error.code).toBe(RECIPE_ERROR_CODES.invalid);
  return typeof result.error.details?.path === 'string' ? result.error.details.path : '';
}

function denialGrant(result: AppResult<unknown>): unknown {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected a denial');
  return result.error.details?.grant;
}

function browseHandler(url: string) {
  const parsed = new URL(url);
  if (parsed.pathname !== '/titles') return undefined;
  if (parsed.searchParams.get('sort') === 'latest') {
    return {
      body: loadText(
        parsed.searchParams.get('page') === '2'
          ? '../fixtures/browse/latest-page2.json'
          : '../fixtures/browse/latest.json',
      ),
    };
  }
  if (parsed.searchParams.get('sort') === 'popular') {
    return { body: loadText('../fixtures/browse/popular.json') };
  }
  return undefined;
}

describe('browse operations and section declarations (v2)', () => {
  it('accepts a v2 document declaring browseLatest/browsePopular and matching sections', () => {
    const validated = validateRecipeDocument(browseRecipe());
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    expect(validated.value.schemaVersion).toBe(2);
    if (validated.value.schemaVersion !== 2) return;
    expect(validated.value.sections).toEqual({
      latest: { operation: 'browseLatest' },
      popular: { operation: 'browsePopular' },
    });
  });

  it('accepts one/repeated language modes on browse operations and rejects full-feed typed', () => {
    for (const language of [
      { mode: 'none' },
      { mode: 'one', queryParam: 'lang' },
      { mode: 'repeated', queryParam: 'lang' },
    ]) {
      const recipe = browseRecipe();
      operationOf(recipe, 'browseLatest')['language'] = language;
      expect(validateRecipeDocument(recipe).ok).toBe(true);
    }
    const fullFeed = browseRecipe();
    operationOf(fullFeed, 'browseLatest')['language'] = { mode: 'full-feed' };
    expect(invalidPath(fullFeed)).toBe('operations.browseLatest.language');
  });

  it.each(['POST', 'HEAD'])('rejects a non-GET browse operation %s typed', (method) => {
    const recipe = browseRecipe();
    const request = operationOf(recipe, 'browseLatest')['request'] as JsonObject;
    request['method'] = method;
    expect(invalidPath(recipe)).toContain('operations.browseLatest.request');
  });

  it('rejects a browse operation missing its request template or map fields typed', () => {
    const missingUrl = browseRecipe();
    delete (operationOf(missingUrl, 'browseLatest')['request'] as JsonObject)['url'];
    expect(invalidPath(missingUrl)).toContain('operations.browseLatest.request');

    const missingRequest = browseRecipe();
    delete operationOf(missingRequest, 'browsePopular')['request'];
    expect(invalidPath(missingRequest)).toContain('operations.browsePopular.request');

    const missingTitle = browseRecipe();
    (operationOf(missingTitle, 'browseLatest')['map'] as JsonObject) = { mangaId: 'id' };
    expect(invalidPath(missingTitle)).toContain('operations.browseLatest.map');
  });

  it('rejects malformed section declarations and v1 browse syntax typed', () => {
    const wrongOperation = browseRecipe();
    wrongOperation['sections'] = { latest: { operation: 'browsePopular' } };
    expect(invalidPath(wrongOperation)).toBe('sections.latest.operation');

    const searchMapping = browseRecipe();
    searchMapping['capabilities'] = ['search'];
    searchMapping['operations'] = { search: operationOf(searchMapping, 'browseLatest') };
    searchMapping['sections'] = { latest: { operation: 'search' } };
    expect(invalidPath(searchMapping)).toBe('sections.latest.operation');

    const extraField = browseRecipe();
    extraField['sections'] = {
      latest: { operation: 'browseLatest', extra: true },
    };
    expect(invalidPath(extraField)).toContain('sections.latest');

    const unknownSection = browseRecipe();
    unknownSection['sections'] = { trending: { operation: 'browseLatest' } };
    expect(invalidPath(unknownSection)).toContain('sections');

    const completelyUnknownSection = browseRecipe();
    completelyUnknownSection['sections'] = { featured: { operation: 'browseLatest' } };
    expect(invalidPath(completelyUnknownSection)).toContain('sections');

    const undeclared = browseRecipe();
    delete (undeclared['operations'] as JsonObject)['browsePopular'];
    undeclared['capabilities'] = ['browseLatest'];
    // The sections declaration references an operation that is no longer declared.
    expect(invalidPath(undeclared)).toContain('sections.popular');
  });

  it('rejects browse operations and sections in a frozen v1 document', () => {
    const v1 = browseRecipe();
    v1['schemaVersion'] = 1;
    for (const name of ['browseLatest', 'browsePopular']) {
      const op = operationOf(v1, name);
      (op['request'] as JsonObject)['method'] = 'GET';
      delete op['language'];
    }
    v1['capabilities'] = ['browseLatest', 'browsePopular'];
    const validated = validateRecipeDocument(v1);
    expect(validated.ok).toBe(false);
    if (validated.ok) return;
    expect(validated.error.code).toBe(RECIPE_ERROR_CODES.invalid);
  });
});

describe('v2 browse execution', () => {
  it('maps a browse page, dedupes by stable manga id and reports paging hasMore', async () => {
    const recipe = browseRecipe();
    const stub = createStubRequest(browseHandler);
    const first = await runRecipeOperation(
      recipe,
      'browseLatest',
      { page: 1, limit: 20 },
      {
        request: stub.request,
        contentSelection: { kind: 'only', tags: ['es', 'pt-BR'] },
      },
    );
    expect(first).toEqual({
      ok: true,
      value: {
        items: [
          { providerMangaId: 'latest-1', title: 'Latest One' },
          { providerMangaId: 'latest-2', title: 'Latest Two' },
        ],
        hasMore: true,
      },
    });
    expect(stub.calls).toHaveLength(1);
    expect(stub.calls[0]?.operation).toBe('browseLatest');
    const firstUrl = new URL(stub.calls[0]?.url ?? '');
    expect(firstUrl.searchParams.get('sort')).toBe('latest');
    expect(firstUrl.searchParams.getAll('lang')).toEqual(['es', 'pt-BR']);

    const secondStub = createStubRequest(browseHandler);
    const second = await runRecipeOperation(
      recipe,
      'browseLatest',
      { page: 2, limit: 20 },
      { request: secondStub.request, contentSelection: { kind: 'all' } },
    );
    expect(second).toEqual({
      ok: true,
      value: {
        items: [{ providerMangaId: 'latest-3', title: 'Latest Three' }],
        hasMore: false,
      },
    });
    const secondUrl = new URL(secondStub.calls[0]?.url ?? '');
    expect(secondUrl.searchParams.getAll('lang')).toEqual(['en', 'es', 'pt-BR']);
  });

  it('keeps a none-language browse operation free of any language parameter', async () => {
    const stub = createStubRequest(browseHandler);
    const result = await runRecipeOperation(
      browseRecipe(),
      'browsePopular',
      { page: 1, limit: 20 },
      { request: stub.request, contentSelection: { kind: 'only', tags: ['es'] } },
    );
    expect(result).toEqual({
      ok: true,
      value: {
        items: [
          { providerMangaId: 'popular-1', title: 'Popular One' },
          { providerMangaId: 'popular-2', title: 'Popular Two' },
        ],
        hasMore: false,
      },
    });
    const url = new URL(stub.calls[0]?.url ?? '');
    expect(url.searchParams.has('lang')).toBe(false);
    expect(stub.calls[0]?.operation).toBe('browsePopular');
  });

  it('refuses an unexpressible one-language selection before any request', async () => {
    const recipe = browseRecipe();
    operationOf(recipe, 'browseLatest')['language'] = { mode: 'one', queryParam: 'lang' };
    const stub = createStubRequest(browseHandler);
    const result = await runRecipeOperation(
      recipe,
      'browseLatest',
      { page: 1 },
      { request: stub.request, contentSelection: { kind: 'all' } },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe(RECIPE_ERROR_CODES.languageUnsupported);
    expect(stub.calls).toHaveLength(0);

    const oneStub = createStubRequest(browseHandler);
    const accepted = await runRecipeOperation(
      recipe,
      'browseLatest',
      { page: 1 },
      { request: oneStub.request, contentSelection: { kind: 'only', tags: ['es'] } },
    );
    expect(accepted.ok).toBe(true);
    expect(new URL(oneStub.calls[0]?.url ?? '').searchParams.getAll('lang')).toEqual(['es']);
  });

  it('supports HTML browse operations through the same map grammar', async () => {
    const htmlRecipe: JsonObject = {
      schemaVersion: 2,
      id: 'browse-html',
      name: 'Browse HTML',
      version: '1.0.0',
      source: 'https://example.com',
      domains: ['api.example.com'],
      languages: ['en'],
      contentFlags: { nsfw: false, suggestive: false, violence: false },
      capabilities: ['browseLatest'],
      sections: { latest: { operation: 'browseLatest' } },
      operations: {
        browseLatest: {
          response: 'html',
          request: {
            method: 'GET',
            url: 'https://api.example.com/latest?page={page}',
            params: { page: { type: 'integer', min: 1, default: 1 } },
          },
          pagination: { mode: 'page', pageParam: 'page' },
          items: 'li.title',
          map: {
            mangaId: { selector: '.id' },
            title: { selector: '.name' },
          },
        },
      },
    };
    const stub = createStubRequest(() => ({
      body: '<ul><li class="title"><span class="id">h1</span><span class="name">HTML One</span></li><li class="title"><span class="id">h1</span><span class="name">HTML Dup</span></li><li class="title"><span class="id">h2</span><span class="name">HTML Two</span></li></ul>',
    }));
    const result = await runRecipeOperationPage(
      htmlRecipe,
      'browseLatest',
      { page: 1 },
      { request: stub.request },
    );
    expect(result).toEqual({
      ok: true,
      value: {
        items: [
          { providerMangaId: 'h1', title: 'HTML One' },
          { providerMangaId: 'h2', title: 'HTML Two' },
        ],
        hasMore: true,
      },
    });
  });

  it('validates browse request intents against the reviewed operation grant', () => {
    const validated = validateRecipeDocument(browseRecipe());
    if (!validated.ok) throw new Error(validated.error.message);
    const recipe = validated.value;
    const intent = (url: string, operation: 'browseLatest' | 'browsePopular' = 'browseLatest') =>
      validateRecipeRequestIntent(recipe, operation, { url, method: 'GET', timeoutMs: 1_000 });
    expect(
      intent('https://api.example.com/titles?page=1&limit=20&sort=latest&lang=en&lang=es').ok,
    ).toBe(true);
    const wrongPath = intent('https://api.example.com/other?page=1&limit=20&sort=latest');
    expect(denialGrant(wrongPath)).toBe('path');
    const wrongQuery = intent('https://api.example.com/titles?page=1&limit=20&sort=latest&extra=1');
    expect(denialGrant(wrongQuery)).toBe('query');
    const wrongSort = intent('https://api.example.com/titles?page=1&limit=20&sort=popular');
    expect(wrongSort.ok).toBe(false);
    const wrongOperation = intent(
      'https://api.example.com/titles?page=1&limit=20&sort=latest',
      'browsePopular',
    );
    expect(denialGrant(wrongOperation)).toBe('query');
    const undeclaredOperation = validateRecipeRequestIntent(recipe, 'search', {
      url: 'https://api.example.com/titles?page=1&limit=20&sort=latest',
      method: 'GET',
      timeoutMs: 1_000,
    });
    expect(denialGrant(undeclaredOperation)).toBe('path');
    const missingLanguage = intent('https://api.example.com/titles?page=1&limit=20&sort=latest');
    expect(denialGrant(missingLanguage)).toBe('language');
  });

  it('validates browse RPC operations and search-shaped results', () => {
    const fields = {
      jobId: 'job-browse',
      instanceGeneration: 1,
      providerId: 'browse-fixture',
      recipeDigest: 'a'.repeat(64),
      operation: 'browseLatest' as const,
    };
    expect(
      parseRecipeRpcMessage(
        createRecipeRpcJobMessage('result', fields, {
          outcome: {
            ok: true,
            value: { items: [{ providerMangaId: 'm1', title: 'One' }], hasMore: true },
          },
        }),
      ).ok,
    ).toBe(true);
    expect(
      parseRecipeRpcMessage(
        createRecipeRpcJobMessage('result', fields, {
          outcome: { ok: true, value: { items: 'nope' } },
        }),
      ).ok,
    ).toBe(false);
  });
});

describe('source numbers on a list (v2)', () => {
  const mapping = (extra: JsonObject, scoreScale?: number): JsonObject => {
    const recipe = browseRecipe();
    const op = operationOf(recipe, 'browsePopular');
    op['map'] = { ...(op['map'] as JsonObject), ...extra };
    if (scoreScale !== undefined) op['scoreScale'] = scoreScale;
    return recipe;
  };
  const numbers = { communityScore: 'score', chapterCount: 'count' };

  it('reads the score on the app’s 0 to 10 scale and drops only a value it cannot read', async () => {
    const fixture = JSON.parse(loadText('../fixtures/browse/popular.json')) as JsonObject;
    const key = Object.keys(fixture).find((name) => Array.isArray(fixture[name]))!;
    const row = (fixture[key] as JsonObject[])[0]!;
    const idKey = Object.keys(row).find((name) => /id/i.test(name))!;
    const rows = [
      { score: 4.5, count: 142 },
      { score: '3,5', count: '12' },
      { score: 0, count: 0 },
      { score: 'N/A', count: '12 chapters' },
      { score: 9, count: 1.5 },
      {},
    ].map((extra, index) => ({ ...row, [idKey]: `n-${index}`, ...extra }));
    const stub = createStubRequest(() => ({ body: JSON.stringify({ ...fixture, [key]: rows }) }));
    const result = await runRecipeOperation(
      mapping(numbers, 5),
      'browsePopular',
      { page: 1, limit: 20 },
      { request: stub.request, contentSelection: { kind: 'all' } },
    );
    expect(result).toMatchObject({ ok: true });
    if (!result.ok) return;
    const items = (result.value as unknown as { items: JsonObject[] }).items;
    expect(items.map((item) => [item['communityScore'], item['chapterCount']])).toEqual([
      [9, 142],
      [7, 12],
      [undefined, undefined],
      [undefined, undefined],
      [undefined, undefined],
      [undefined, undefined],
    ]);
  });

  it('reads the newest chapter and its time, and leaves out what it cannot read', async () => {
    const rows = [
      { chapter: '#241', at: '2026-12-29T10:30:00+02:00' },
      { chapter: 'Chapter 12.5', at: '2026-12-29 10:30' },
      { chapter: 'Oneshot', at: '2 days ago' },
      { chapter: 7, at: '2026-12-29' },
      {},
    ].map((extra, index) => ({ id: `d-${index}`, title: `Title ${index}`, ...extra }));
    const recipe = browseRecipe();
    const latest = operationOf(recipe, 'browseLatest');
    latest['map'] = {
      ...(latest['map'] as JsonObject),
      latestChapter: 'chapter',
      latestChapterAt: 'at',
    };
    const stub = createStubRequest(() => ({ body: JSON.stringify({ total: 5, data: rows }) }));
    const result = await runRecipeOperation(
      recipe,
      'browseLatest',
      { page: 1, limit: 20 },
      { request: stub.request, contentSelection: { kind: 'all' } },
    );
    expect(result).toMatchObject({ ok: true });
    if (!result.ok) return;
    const items = (result.value as unknown as { items: JsonObject[] }).items;
    expect(items.map((item) => [item['latestChapter'], item['latestChapterAt']])).toEqual([
      ['241', '2026-12-29T08:30:00.000Z'],
      ['12.5', '2026-12-29T10:30:00.000Z'],
      [undefined, undefined],
      ['7', '2026-12-29'],
      [undefined, undefined],
    ]);
  });

  it('reads the chapter the site means, and only dates that say which day they are', async () => {
    const recipe = browseRecipe();
    const latest = operationOf(recipe, 'browseLatest');
    latest['map'] = {
      ...(latest['map'] as JsonObject),
      latestChapter: 'chapter',
      latestChapterAt: 'at',
    };
    const read = async (field: 'chapter' | 'at', written: readonly unknown[]) => {
      const data = written.map((value, index) => ({
        id: `t${index}`,
        name: `Title ${index}`,
        title: `Title ${index}`,
        [field]: value,
      }));
      const stub = createStubRequest(() => ({ body: JSON.stringify({ total: 5, data }) }));
      const result = await runRecipeOperation(
        recipe,
        'browseLatest',
        { page: 1, limit: 20 },
        { request: stub.request, contentSelection: { kind: 'all' } },
      );
      if (!result.ok) throw new Error(result.error.message);
      const items = (result.value as unknown as { items: JsonObject[] }).items;
      return items.map((item) => item[field === 'at' ? 'latestChapterAt' : 'latestChapter']);
    };
    const chapters = {
      '#241': '241',
      'Vol. 2 Ch. 14': '14',
      'Season 2 - 40': '40',
      '#1 pick - Chapter 40': '40',
      'Vol #2 Ch. 14': '14',
      'Chapter #15': '15',
      [`Chapter 3${','.repeat(100_000)}`]: undefined,
      'S2 Episode 7.5': '7.5',
      'Capítulo 12': '12',
      'chapter-8': '8',
      'Chapter 1,234': '1234',
      '007': '7',
      '2 of 40': undefined,
      '-3': undefined,
      '0': undefined,
      Oneshot: undefined,
      ['4'.repeat(400)]: undefined,
    };
    expect(await read('chapter', Object.keys(chapters))).toEqual(Object.values(chapters));
    const dates = {
      '2026-12-28': '2026-12-28',
      // Without a zone it is UTC wherever the reader is, not the reader's own hour.
      '2026-12-28 08:30': '2026-12-28T08:30:00.000Z',
      '2026-12-28T08:30:15': '2026-12-28T08:30:15.000Z',
      '2026-12-28T08:30:15.250-03:00': '2026-12-28T11:30:15.000Z',
      '2026-12-28T08:30:15+0530': '2026-12-28T03:00:15.000Z',
      '2024-02-29': '2024-02-29',
      '2026-02-31': undefined,
      '2026-13-01': undefined,
      '2026-12-28T25:00': undefined,
      '05/12/2026': undefined,
      'Dec 28': undefined,
      'Chapter 5': undefined,
      '2 hours ago': undefined,
    };
    expect(await read('at', Object.keys(dates))).toEqual(Object.values(dates));
  });

  it('reads what the list says about each series and leaves out words it does not know', async () => {
    const fixture = JSON.parse(loadText('../fixtures/browse/popular.json')) as JsonObject;
    const key = Object.keys(fixture).find((name) => Array.isArray(fixture[name]))!;
    const row = (fixture[key] as JsonObject[])[0]!;
    const idKey = Object.keys(row).find((name) => /id/i.test(name))!;
    const rows = [
      { state: 'Finished', since: '2015-03-01', audience: 'Shonen', genres: ['Action', 'Action'] },
      { state: 'Soon', since: 'TBA', audience: 'Everyone', genres: [] },
    ].map((facts, index) => ({ ...row, ...facts, [idKey]: `facts-${index}` }));
    const stub = createStubRequest(() => ({ body: JSON.stringify({ ...fixture, [key]: rows }) }));
    const result = await runRecipeOperation(
      mapping({
        status: 'state',
        releaseYear: 'since',
        demographic: 'audience',
        tags: 'genres',
      }),
      'browsePopular',
      { page: 1, limit: 20 },
      { request: stub.request, contentSelection: { kind: 'all' } },
    );
    expect(result).toMatchObject({ ok: true });
    if (!result.ok) return;
    const { items } = result.value as unknown as { items: JsonObject[] };
    expect(items[0]).toMatchObject({
      status: 'completed',
      releaseYear: 2015,
      demographic: 'shounen',
      tags: [{ id: 'action', label: 'Action' }],
    });
    for (const name of ['status', 'releaseYear', 'demographic', 'tags']) {
      expect(items[1]).not.toHaveProperty(name);
    }
  });

  it('refuses a scale with no score, an unknown scale and v1 documents', () => {
    expect(invalidPath(mapping({}, 5))).toBe('operations.browsePopular.scoreScale');
    expect(invalidPath(mapping(numbers, 7))).toContain('operations.browsePopular');
    const v1 = loadJson('../fixtures/mangadex/v1.recipe.json') as JsonObject;
    const search = operationOf(v1, 'search');
    search['map'] = { ...(search['map'] as JsonObject), chapterCount: 'count' };
    expect(invalidPath(v1)).toBe('operations.search.map.chapterCount');
    const v1Detail = loadJson('../fixtures/mangadex/v1.recipe.json') as JsonObject;
    const detail = operationOf(v1Detail, 'detail');
    detail['map'] = { ...(detail['map'] as JsonObject), status: 'status' };
    expect(invalidPath(v1Detail)).toBe('operations.detail.map.status');
  });
});

function fullDiscoverRecipe(overrides: JsonObject = {}): JsonObject {
  const listOp = (sort: string) => ({
    response: 'json',
    request: {
      method: 'GET',
      url: `https://api.example.com/titles?page={page}&limit={limit}&sort=${sort}`,
      params: {
        page: { type: 'integer', min: 1, default: 1 },
        limit: { type: 'integer', min: 1, max: 100, default: 20 },
      },
    },
    language: { mode: 'none' },
    pagination: { mode: 'page', pageParam: 'page', limitParam: 'limit', totalPath: 'json.total' },
    items: 'json.data[]',
    map: { mangaId: 'id', title: 'title' },
  });
  return {
    schemaVersion: 2,
    id: 'full-discover',
    name: 'Full Discover shop',
    version: '2.0.0',
    source: 'https://example.com',
    domains: ['api.example.com'],
    languages: ['en', 'es'],
    contentFlags: { nsfw: false, suggestive: false, violence: false },
    capabilities: [
      'browseLatest',
      'browsePopular',
      'browseTrending',
      'browseRecent',
      'browseTopRated',
      'browseFinished',
      'browseGenre',
    ],
    sections: {
      latest: { operation: 'browseLatest' },
      popular: { operation: 'browsePopular' },
      trending: { operation: 'browseTrending' },
      recent: { operation: 'browseRecent' },
      topRated: { operation: 'browseTopRated' },
      finished: { operation: 'browseFinished' },
      genres: {
        operation: 'browseGenre',
        items: [
          { id: 'genre-action', title: 'Action', genre: 'action' },
          { id: 'genre-romance', title: 'Romance', genre: 'romance' },
          { id: 'genre-slice-of-life', title: 'Slice of life', genre: 'slice-of-life' },
        ],
      },
    },
    operations: {
      browseLatest: listOp('latest'),
      browsePopular: listOp('popular'),
      browseTrending: listOp('trending'),
      browseRecent: listOp('recent'),
      browseTopRated: listOp('top-rated'),
      browseFinished: listOp('finished'),
      browseGenre: {
        response: 'json',
        request: {
          method: 'GET',
          url: 'https://api.example.com/genres/{genre}?page={page}&limit={limit}&offset={offset}',
          params: {
            genre: {
              type: 'string',
              required: true,
              minLength: 1,
              maxLength: 64,
              enum: ['action', 'romance', 'slice-of-life'],
            },
            page: { type: 'integer', min: 1, default: 1 },
            limit: { type: 'integer', min: 1, max: 100, default: 20 },
            offset: { type: 'integer', min: 0, default: 0 },
          },
        },
        language: { mode: 'none' },
        pagination: {
          mode: 'offset',
          pageParam: 'page',
          limitParam: 'limit',
          offsetParam: 'offset',
          totalPath: 'json.total',
        },
        items: 'json.data[]',
        map: { mangaId: 'id', title: 'title' },
      },
    },
    ...overrides,
  };
}

describe('extended Discover browse sections and genres (v2)', () => {
  it('validates all extended sections, operations and canonical genre declarations', () => {
    const validated = validateRecipeDocument(fullDiscoverRecipe());
    expect(validated.ok).toBe(true);
    if (!validated.ok || validated.value.schemaVersion !== 2) return;
    expect(validated.value.sections).toEqual({
      latest: { operation: 'browseLatest' },
      popular: { operation: 'browsePopular' },
      trending: { operation: 'browseTrending' },
      recent: { operation: 'browseRecent' },
      topRated: { operation: 'browseTopRated' },
      finished: { operation: 'browseFinished' },
      genres: {
        operation: 'browseGenre',
        items: [
          { id: 'genre-action', title: 'Action', genre: 'action' },
          { id: 'genre-romance', title: 'Romance', genre: 'romance' },
          { id: 'genre-slice-of-life', title: 'Slice of life', genre: 'slice-of-life' },
        ],
      },
    });
  });

  it('rejects undeclared operations, malformed genre ids, duplicate genres and unsafe genre params', () => {
    // Missing capability/operation for finished section
    const missingFinished = fullDiscoverRecipe();
    delete (missingFinished['operations'] as JsonObject)['browseFinished'];
    missingFinished['capabilities'] = (missingFinished['capabilities'] as string[]).filter(
      (c) => c !== 'browseFinished',
    );
    expect(invalidPath(missingFinished)).toBe('sections.finished.operation');

    // Missing browseGenre operation when sections.genres is declared
    const missingGenreOp = fullDiscoverRecipe();
    delete (missingGenreOp['operations'] as JsonObject)['browseGenre'];
    missingGenreOp['capabilities'] = (missingGenreOp['capabilities'] as string[]).filter(
      (c) => c !== 'browseGenre',
    );
    expect(invalidPath(missingGenreOp)).toBe('sections.genres.operation');

    // Wrong operation referenced by topRated
    const wrongTopRated = fullDiscoverRecipe();
    (wrongTopRated['sections'] as JsonObject)['topRated'] = { operation: 'browsePopular' };
    expect(invalidPath(wrongTopRated)).toBe('sections.topRated.operation');

    // Non-genre-prefixed genre id
    const badGenreId = fullDiscoverRecipe();
    (badGenreId['sections'] as JsonObject)['genres'] = {
      operation: 'browseGenre',
      items: [{ id: 'action', title: 'Action', genre: 'action' }],
    };
    expect(invalidPath(badGenreId)).toBe('sections.genres.items.0.id');

    // Duplicate genre id
    const dupGenre = fullDiscoverRecipe();
    (dupGenre['sections'] as JsonObject)['genres'] = {
      operation: 'browseGenre',
      items: [
        { id: 'genre-action', title: 'Action', genre: 'action' },
        { id: 'genre-action', title: 'Action 2', genre: 'romance' },
      ],
    };
    expect(invalidPath(dupGenre)).toBe('sections.genres.items.1.id');

    // Unsafe genre values (path traversal / URL injection)
    for (const badValue of ['../admin', 'action/sub', 'https://evil.com', 'action?a=1', '%2e%2e']) {
      const injected = fullDiscoverRecipe();
      (injected['sections'] as JsonObject)['genres'] = {
        operation: 'browseGenre',
        items: [{ id: 'genre-action', title: 'Action', genre: badValue }],
      };
      expect(invalidPath(injected)).toBe('sections.genres.items.0.genre');
    }

    // Genre value outside browseGenre enum
    const outsideEnum = fullDiscoverRecipe();
    (outsideEnum['sections'] as JsonObject)['genres'] = {
      operation: 'browseGenre',
      items: [{ id: 'genre-horror', title: 'Horror', genre: 'horror' }],
    };
    expect(invalidPath(outsideEnum)).toBe('sections.genres.items.0.genre');

    // browseGenre without string genre param
    const noGenreParam = fullDiscoverRecipe();
    operationOf(noGenreParam, 'browseGenre')['request'] = {
      method: 'GET',
      url: 'https://api.example.com/genres?page={page}',
      params: { page: { type: 'integer', min: 1, default: 1 } },
    };
    delete operationOf(noGenreParam, 'browseGenre')['pagination'];
    delete (noGenreParam['sections'] as JsonObject)['genres'];
    expect(invalidPath(noGenreParam)).toBe('operations.browseGenre.request.params.genre');

    // browseGenre with non-string genre param
    const intGenreParam = fullDiscoverRecipe();
    operationOf(intGenreParam, 'browseGenre')['request'] = {
      method: 'GET',
      url: 'https://api.example.com/genres/{genre}',
      params: { genre: { type: 'integer', min: 1 } },
    };
    delete operationOf(intGenreParam, 'browseGenre')['pagination'];
    delete (intGenreParam['sections'] as JsonObject)['genres'];
    expect(invalidPath(intGenreParam)).toBe('operations.browseGenre.request.params.genre.type');
  });

  it('executes browseTrending, browseRecent, browseTopRated, browseFinished and browseGenre', async () => {
    const recipe = fullDiscoverRecipe();
    const stub = createStubRequest((url) => {
      const parsed = new URL(url);
      if (parsed.pathname === '/genres/action') {
        return {
          body: JSON.stringify({
            data: [{ id: 'g-1', title: 'Action Hero' }],
            total: 40,
          }),
        };
      }
      const sort = parsed.searchParams.get('sort') ?? 'unknown';
      return {
        body: JSON.stringify({
          data: [{ id: `${sort}-1`, title: `Title ${sort}` }],
          total: 1,
        }),
      };
    });

    for (const op of [
      'browseTrending',
      'browseRecent',
      'browseTopRated',
      'browseFinished',
    ] as const) {
      const result = await runRecipeOperation(
        recipe,
        op,
        { page: 1, limit: 20 },
        { request: stub.request },
      );
      expect(result).toMatchObject({
        ok: true,
        value: { items: [{ providerMangaId: expect.any(String) }] },
      });
    }

    const genreResult = await runRecipeOperation(
      recipe,
      'browseGenre',
      { genre: 'action', offset: 20, limit: 20 },
      { request: stub.request },
    );
    expect(genreResult).toEqual({
      ok: true,
      value: {
        items: [{ providerMangaId: 'g-1', title: 'Action Hero' }],
        hasMore: false,
      },
    });
    const lastCall = stub.calls[stub.calls.length - 1];
    expect(lastCall?.operation).toBe('browseGenre');
    expect(lastCall?.url).toBe('https://api.example.com/genres/action?page=1&limit=20&offset=20');
  });

  it('refuses unsafe genre params at runtime and in host intent validation', async () => {
    // Recipe without an enum on genre: runtime & plan must still reject injection/traversal.
    const openGenreRecipe = fullDiscoverRecipe();
    operationOf(openGenreRecipe, 'browseGenre')['request'] = {
      method: 'GET',
      url: 'https://api.example.com/titles?genre={genre}&page={page}',
      params: {
        genre: { type: 'string', required: true, minLength: 1, maxLength: 64 },
        page: { type: 'integer', min: 1, default: 1 },
      },
    };
    operationOf(openGenreRecipe, 'browseGenre')['pagination'] = { mode: 'page', pageParam: 'page' };
    const validated = validateRecipeDocument(openGenreRecipe);
    if (!validated.ok) throw new Error(validated.error.message);

    const stub = createStubRequest(() => ({ body: JSON.stringify({ data: [] }) }));
    for (const bad of ['../admin', 'action/../../etc', 'https://evil.com', '%2e%2e', 'a?b=c']) {
      const run = await runRecipeOperation(
        validated.value,
        'browseGenre',
        { genre: bad, page: 1 },
        { request: stub.request },
      );
      expect(run).toMatchObject({
        ok: false,
        error: { code: RECIPE_ERROR_CODES.paramsInvalid },
      });
    }
    expect(stub.calls).toHaveLength(0);

    // Host intent validation rejects query-based traversal, missing genre, repeated genre, and path traversal.
    expect(
      validateRecipeRequestIntent(validated.value, 'browseGenre', {
        url: 'https://api.example.com/titles?genre=action&page=1',
        method: 'GET',
        timeoutMs: 1_000,
      }).ok,
    ).toBe(true);
    expect(
      denialGrant(
        validateRecipeRequestIntent(validated.value, 'browseGenre', {
          url: 'https://api.example.com/titles?genre=../admin&page=1',
          method: 'GET',
          timeoutMs: 1_000,
        }),
      ),
    ).toBe('query');
    expect(
      denialGrant(
        validateRecipeRequestIntent(validated.value, 'browseGenre', {
          url: 'https://api.example.com/titles?page=1',
          method: 'GET',
          timeoutMs: 1_000,
        }),
      ),
    ).toBe('query');
    expect(
      denialGrant(
        validateRecipeRequestIntent(validated.value, 'browseGenre', {
          url: 'https://api.example.com/titles?genre=action&genre=romance&page=1',
          method: 'GET',
          timeoutMs: 1_000,
        }),
      ),
    ).toBe('query');

    // Path-based recipe enforces enum and rejects traversal
    const pathRecipe = validateRecipeDocument(fullDiscoverRecipe());
    if (!pathRecipe.ok) throw new Error(pathRecipe.error.message);
    expect(
      validateRecipeRequestIntent(pathRecipe.value, 'browseGenre', {
        url: 'https://api.example.com/genres/action?page=1&limit=20&offset=0',
        method: 'GET',
        timeoutMs: 1_000,
      }).ok,
    ).toBe(true);
    expect(
      denialGrant(
        validateRecipeRequestIntent(pathRecipe.value, 'browseGenre', {
          url: 'https://api.example.com/genres/horror?page=1&limit=20&offset=0',
          method: 'GET',
          timeoutMs: 1_000,
        }),
      ),
    ).toBe('path');
    expect(
      denialGrant(
        validateRecipeRequestIntent(pathRecipe.value, 'browseGenre', {
          url: 'https://api.example.com/genres/%2e%2e?page=1&limit=20&offset=0',
          method: 'GET',
          timeoutMs: 1_000,
        }),
      ),
    ).toBe('path');

    // RPC accepts new browse operations
    for (const operation of [
      'browseTrending',
      'browseRecent',
      'browseTopRated',
      'browseFinished',
      'browseGenre',
    ] as const) {
      expect(
        parseRecipeRpcMessage(
          createRecipeRpcJobMessage(
            'result',
            {
              jobId: `job-${operation}`,
              instanceGeneration: 1,
              providerId: 'full-discover',
              recipeDigest: 'a'.repeat(64),
              operation,
            },
            {
              outcome: {
                ok: true,
                value: { items: [{ providerMangaId: 'm1', title: 'One' }], hasMore: false },
              },
            },
          ),
        ).ok,
      ).toBe(true);
    }
  });
});
